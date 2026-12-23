// Игровая сессия: одна подготовка/игра за раз, прогресс и статусы в интерфейс, учёт времени игры.
import type { ChildProcess } from 'node:child_process'
import type { GameState, Instance, IpcEvents, PlayRequest, Result } from '@shared/ipc'
import * as store from './store'
import * as game from './engine/game'
import * as java from './engine/java'
import * as loaders from './engine/loaders'
import * as versions from './engine/versions'
import * as backups from './engine/backups'
import * as accountsSvc from './accounts'
import * as crash from './engine/crash'
import * as skinmod from './engine/skinmod'
import { boostIfWeak } from './engine/instances'
import { cpuPercent, sample, type ProcSample } from './engine/procstat'
import fs from 'node:fs'
import path from 'node:path'

type Send = <K extends keyof IpcEvents>(event: K, payload: IpcEvents[K]) => void

interface Job { abort: AbortController; running: boolean; instanceId: string | null; proc?: ChildProcess; monitor?: NodeJS.Timeout }

export class GameSession {
  private job: Job | null = null
  private tail: string[] = []
  constructor(private send: Send, private onLine: (line: string) => void = () => {}, private watching: () => boolean = () => true) {}

  /** Раз в несколько секунд замеряет память и ЦП игры, пока окно лаунчера на виду (в трее замеры не нужны и только грузили бы ПК). */
  private monitor(job: Job): void {
    const pid = job.proc?.pid
    if (!pid) return
    let prev: ProcSample | null = null
    let busy = false
    job.monitor = setInterval(async () => {
      if (busy || !this.watching()) { prev = null; return }
      busy = true
      try {
        const cur = await sample(pid)
        if (cur && this.job === job) {
          if (prev) this.send('mc:stats', { instanceId: job.instanceId, ramMb: Math.round(cur.wsBytes / 1048576), cpuPct: cpuPercent(prev, cur) })
          prev = cur
        }
      } finally { busy = false }
    }, 4000)
    job.monitor.unref()
  }

  state(): GameState { return { busy: this.job !== null, running: Boolean(this.job?.running), instanceId: this.job?.instanceId ?? null } }

  /** Проверяет и докачивает файлы версии (Java, клиент, библиотеки, ресурсы, загрузчик) без запуска игры. */
  async repair(req: PlayRequest): Promise<Result<{ repaired: true }>> {
    if (this.job) return { ok: false, error: 'Уже идёт подготовка или игра запущена' }
    const job: Job = { abort: new AbortController(), running: false, instanceId: req.instanceId }
    this.job = job
    this.send('mc:status', { state: 'preparing', instanceId: req.instanceId })
    try {
      await game.prepare(store.gameRoot(), { versionId: req.versionId, loader: req.loader, loaderVersion: req.loaderVersion, instanceId: req.instanceId ?? undefined, repair: true }, { signal: job.abort.signal, emit: p => this.send('mc:progress', p) })
      return { ok: true, repaired: true }
    } catch (e) { return { ok: false, error: (e as Error).name === 'AbortError' ? 'Отменено' : (e as Error).message } } finally {
      this.job = null
      this.send('mc:status', { state: 'exited', instanceId: req.instanceId, code: 0 })
    }
  }

  cancel(): boolean { if (!this.job || this.job.running) return false; this.job.abort.abort(); return true }
  stop(): boolean { if (!this.job?.proc) return false; this.job.proc.kill(); return true }

  private instance(id: string | null): Instance | null { return id ? store.instances.read().find(i => i.id === id) ?? null : null }

  async play(req: PlayRequest): Promise<Result<{ java: number }>> {
    if (this.job) return { ok: false, error: 'Уже идёт подготовка или игра запущена' }
    const s = store.getSettings()
    const inst = this.instance(req.instanceId)
    const job: Job = { abort: new AbortController(), running: false, instanceId: req.instanceId }
    this.job = job
    this.tail = []
    this.send('mc:status', { state: 'preparing', instanceId: req.instanceId })
    const startedAt = Date.now()
    try {
      if (s.autoBoost && inst && boostIfWeak(store.gameRoot(), inst)) {
        this.touch(inst.id, { gfx: 'low' })
        this.send('app:notice', { text: `Компьютер слабый, поэтому для «${inst.name}» включены лёгкие настройки графики. Вернуть можно в настройках сборки.` })
      }
      const acc = store.accounts.read().find(a => a.id === s.activeAccount) ?? null
      const auth = await accountsSvc.resolveAuth(acc)
      if (inst) {
        const skinId = acc?.skinId ?? s.skinId
        const skin = skinId ? store.skins.read().find(k => k.id === skinId) ?? null : null
        try { skinmod.prepareLocalSkin(store.gameRoot(), inst.id, auth?.name ?? acc?.name ?? s.username, skin) } catch { /* без своего скина игра всё равно запустится */ }
      }
      const modCount = 0
      const result = await game.play(store.gameRoot(), {
        versionId: req.versionId, loader: req.loader, loaderVersion: req.loaderVersion ?? inst?.loaderVersion, instanceId: req.instanceId ?? undefined,
        username: auth?.name ?? acc?.name ?? s.username, auth, modCount, repair: req.repair,
        ramMb: inst?.ramMb ?? (s.autoRam ? undefined : s.ramMb), javaPath: inst?.javaPath || s.javaPath || null,
        extraJvm: (inst?.jvmArgs || s.jvmArgs || '').split(/\s+/).filter(Boolean)
      }, {
        signal: job.abort.signal,
        emit: p => this.send('mc:progress', p),
        log: line => { this.tail.push(line); if (this.tail.length > 60) this.tail.shift(); this.onLine(line) },
        exit: (code, error) => this.onExit(job, startedAt, code, error)
      })
      job.proc = result.proc
      job.running = true
      this.monitor(job)
      this.touch(req.instanceId, { lastPlayed: Date.now() })
      this.send('mc:status', { state: 'running', instanceId: req.instanceId, ram: result.ram })
      return { ok: true, java: result.java.major }
    } catch (e) {
      this.job = null
      const aborted = (e as Error).name === 'AbortError'
      this.send('mc:status', { state: 'exited', instanceId: req.instanceId, code: null, error: aborted ? undefined : (e as Error).message })
      return { ok: false, error: aborted ? 'Отменено' : (e as Error).message }
    }
  }

  private onExit(job: Job, startedAt: number, code: number | null, error?: string): void {
    if (job.monitor) clearInterval(job.monitor)
    this.job = null
    this.touch(job.instanceId, { playedMs: (this.instance(job.instanceId)?.playedMs ?? 0) + (Date.now() - startedAt) })
    const crashed = code !== 0 && code !== null // null — остановлено пользователем
    let analysis: ReturnType<typeof crash.analyze> | null = null
    if (crashed) {
      try {
        const gameDir = path.join(store.gameRoot(), 'instances', job.instanceId ?? 'default')
        let modFiles: string[] = []
        try { modFiles = fs.readdirSync(path.join(gameDir, 'mods')) } catch { /* папки модов нет */ }
        try { fs.writeFileSync(path.join(store.gameRoot(), 'last-crash.txt'), this.tail.join('\n')) } catch { /* не критично */ }
        analysis = crash.analyze(crash.collect(gameDir, startedAt) + '\n' + this.tail.join('\n'), { code, modFiles })
      } catch { /* анализ — вспомогательная функция */ }
    }
    this.send('mc:status', { state: 'exited', instanceId: job.instanceId, code, error, tail: crashed ? this.tail.slice(-25) : undefined, analysis })
    const s = store.getSettings()
    const id = job.instanceId
    if (id && s.autoBackup) void backups.autoBackup(store.gameRoot(), id, s.backupKeep).then(made => { if (made.length) this.send('worlds:backup', { instanceId: id, made }) }).catch(() => undefined)
  }

  private touch(id: string | null, patch: Partial<Instance>): void {
    if (!id) return
    store.instances.write(store.instances.read().map(i => (i.id === id ? { ...i, ...patch } : i)))
  }
}

export const listJava = async () => (await java.listInstalled(store.gameRoot())).map(j => ({ id: j.id, path: j.path, managed: j.managed, major: j.major, version: j.version, is64: j.is64 }))
export const loaderVersions = (loader: Parameters<typeof loaders.versionsFor>[0], mc: string) => loaders.versionsFor(loader, mc)
export const gameStatus = (req: Parameters<typeof game.status>[1]) => game.status(store.gameRoot(), req)
export const versionList = (force?: boolean) => versions.list(store.gameRoot(), { force })
