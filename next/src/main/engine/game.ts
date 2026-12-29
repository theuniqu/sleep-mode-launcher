// Оркестратор: метаданные → Java → файлы → загрузчик → запуск. Без зависимостей от Electron.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'
import type { Loader } from '@shared/ipc'
import * as versions from './versions'
import * as loaders from './loaders'
import * as java from './java'
import { installGame } from './install'
import * as launch from './launch'
import { Tracker, type ProgressEmit } from './progress'

export interface PlayOptions {
  versionId: string
  loader?: Loader
  loaderVersion?: string
  username?: string
  ramMb?: number
  instanceId?: string
  javaPath?: string | null
  jvmArgs?: string[]
  extraJvm?: string[]
  repair?: boolean
  modCount?: number
  useSystemJava?: boolean
  auth?: launch.AuthSession | null
}
export interface Hooks { emit?: ProgressEmit; log?: (line: string) => void; exit?: (code: number | null, error?: string) => void; signal?: AbortSignal }

async function chooseJava(root: string, opts: PlayOptions & { exactJava: boolean }, need: number, tracker: Tracker, signal?: AbortSignal): Promise<{ path: string; is64: boolean; major: number }> {
  if (opts.javaPath) {
    const p = await java.probe(opts.javaPath)
    if (!p.ok) throw new Error('Указанная Java не запускается: ' + p.error)
    if (!java.compatible(p.major, need)) throw new Error(`Для Minecraft ${opts.versionId} нужна Java ${need}${need <= 8 ? '' : '+'}, указана ${p.major}`)
    return { path: opts.javaPath, is64: p.is64, major: p.major }
  }
  const found = java.pickJava([...(await java.listInstalled(root)), ...(opts.useSystemJava ? await java.listSystem() : [])], need, opts.exactJava)
  if (found) return found
  return java.install(root, need, tracker, signal)
}

export interface Prepared { vj: versions.ResolvedVersion; java: { path: string; is64: boolean; major: number }; loaderInfo: loaders.InstalledLoader | null; rec: java.Recommendation }

const markPath = (root: string, mc: string, loader: string) => path.join(root, 'cache', 'installed', `${loader || 'vanilla'}-${mc}.json`)

export async function prepare(root: string, opts: PlayOptions, { emit, log = () => {}, signal }: Hooks = {}): Promise<Prepared> {
  const tracker = new Tracker(emit)
  tracker.begin('meta', 'Получение метаданных', 0.02)
  const mc = opts.versionId
  const loader: Loader = opts.loader ?? 'vanilla'
  await versions.ensureVersionJson(root, mc, { signal })
  const baseVj = await versions.resolve(root, mc, { signal })
  const jv = await chooseJava(root, { ...opts, exactJava: loader === 'forge' || loader === 'neoforge' }, java.requiredMajor(baseVj), tracker, signal)
  const weights = { client: 0.25, assets: 0.45 }

  let id = mc
  let loaderInfo: loaders.InstalledLoader | null = null
  if (loader === 'forge' || loader === 'neoforge') {
    await installGame(root, baseVj, tracker, { signal, verify: Boolean(opts.repair), weights }) // установщику нужен ванильный клиент
    loaderInfo = await loaders.installWithInstaller(root, loader, mc, opts.loaderVersion, { javaPath: jv.path, tracker, signal, onLine: l => log('[installer] ' + l) })
    id = loaderInfo.id
  } else if (loader === 'fabric' || loader === 'quilt') {
    loaderInfo = await loaders.installProfile(root, loader, mc, opts.loaderVersion, signal)
    id = loaderInfo.id
  }
  const vj = await versions.resolve(root, id, { signal })
  await installGame(root, vj, tracker, { signal, verify: Boolean(opts.repair), weights })
  tracker.finish()
  const mark = markPath(root, mc, loader)
  fs.mkdirSync(path.dirname(mark), { recursive: true })
  fs.writeFileSync(mark, JSON.stringify({ id, loaderVersion: loaderInfo?.loaderVersion, at: Date.now() }))
  return { vj, java: jv, loaderInfo, rec: java.recommend(vj, loader, { mods: opts.modCount ?? 0 }) }
}

export type PlayState = { state: 'install' } | { state: 'play'; installed?: string } | { state: 'update'; installed: string; latest: string }

/** Что показать на кнопке: Установить / Играть / Обновить (есть более новая версия загрузчика). */
export async function status(root: string, { versionId, loader = 'vanilla', loaderVersion }: { versionId: string; loader?: Loader; loaderVersion?: string }): Promise<PlayState> {
  let m: { id: string; loaderVersion?: string }
  try { m = JSON.parse(fs.readFileSync(markPath(root, versionId, loader), 'utf8')) as typeof m } catch { return { state: 'install' } }
  if (!fs.existsSync(path.join(root, 'versions', m.id, m.id + '.json'))) return { state: 'install' }
  if (loader !== 'vanilla' && loaderVersion) return m.loaderVersion === loaderVersion ? { state: 'play', installed: loaderVersion } : { state: 'install' }
  if (loader !== 'vanilla' && m.loaderVersion) {
    try {
      const list = await loaders.versionsFor(loader, versionId)
      const latest = (list.find(x => x.stable) ?? list[0])?.version
      if (latest && latest !== m.loaderVersion) return { state: 'update', installed: m.loaderVersion, latest }
    } catch { /* нет сети — считаем, что обновлений нет */ }
  }
  return { state: 'play', installed: m.loaderVersion }
}

/** Приоритет памяти: заданная явно (сборка или ручная общая) > рекомендуемая; затем ограничения железа и 32-битной Java. */
export function resolveRam(requested: number | undefined, rec: Pick<java.Recommendation, 'recMb' | 'minMb' | 'totalMb'>, jv?: { is64: boolean }): { mb: number; note: string | null } {
  const total = rec.totalMb || Math.floor(os.totalmem() / 1048576)
  let mb = requested ?? rec.recMb
  let note: string | null = null
  const hardMax = Math.max(1024, Math.floor((total * 0.85) / 256) * 256 - 512) // системе нужно место
  const javaMax = jv && !jv.is64 ? 1536 : Infinity // 32-битная Java не умеет больше
  const max = Math.min(hardMax, javaMax)
  if (mb > max) { note = `Память уменьшена с ${(mb / 1024).toFixed(1)} до ${(max / 1024).toFixed(1)} ГБ: ${javaMax < hardMax ? 'у 32-битной Java предел' : 'столько нет в системе'}`; mb = max }
  if (mb < 512) { note = 'Память увеличена до минимума 512 МБ'; mb = 512 }
  if (!note && requested && rec.minMb && requested < rec.minMb) note = `Выделено ${(requested / 1024).toFixed(1)} ГБ — меньше минимума для этой версии (${(rec.minMb / 1024).toFixed(1)} ГБ), возможны вылеты`
  return { mb: Math.round(mb / 64) * 64, note }
}

export interface PlayResult { proc: ChildProcess; java: Prepared['java']; versionId: string; cmd: launch.LaunchCommand; ram: ReturnType<typeof resolveRam> }

export async function play(root: string, opts: PlayOptions, hooks: Hooks = {}): Promise<PlayResult> {
  const prep = await prepare(root, opts, hooks)
  const gameDir = path.join(root, 'instances', opts.instanceId ?? 'default')
  const ram = resolveRam(opts.ramMb, prep.rec, prep.java)
  // Свои аргументы JVM заменяют рекомендуемые (иначе конфликт сборщиков мусора).
  const jvmArgs = opts.extraJvm?.length ? opts.extraJvm : (opts.jvmArgs ?? prep.rec.jvm)
  const cmd = launch.build(root, prep.vj, { username: opts.username ?? 'Steve', javaPath: prep.java.path, gameDir, ramMb: ram.mb, jvmArgs, auth: opts.auth ?? null })
  const proc = launch.start(cmd, { onLog: hooks.log ?? (() => {}), onExit: hooks.exit ?? (() => {}) })
  return { proc, java: prep.java, versionId: prep.vj.id, cmd, ram }
}
