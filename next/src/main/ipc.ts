// Реестр IPC-обработчиков: типы каналов берутся из @shared/ipc, поэтому забытый или неверный канал не соберётся.
import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import os from 'node:os'
import type { PackImportResult, Progress, Account, AccountList, ChannelName, EventName, Instance, IpcChannels, IpcEvents, Settings } from '@shared/ipc'
import * as store from './store'
import * as versions from './engine/versions'
import { GameSession, gameStatus, listJava, loaderVersions } from './session'
import * as mods from './engine/mods'
import * as modrinth from './engine/modrinth'
import * as backups from './engine/backups'
import * as packs from './engine/packs'
import path from 'node:path'

type Handlers = { [K in ChannelName]: (...args: IpcChannels[K]['args']) => IpcChannels[K]['result'] | Promise<IpcChannels[K]['result']> }

const ACCENT_RE = /^#[0-9a-f]{6}$/i
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo))

function sanitizeSettings(patch: Partial<Settings>): Partial<Settings> {
  const p = { ...patch }
  if (p.accent !== undefined && !ACCENT_RE.test(p.accent)) delete p.accent
  if (p.bgHue !== undefined) p.bgHue = clamp(p.bgHue, 0, 360)
  if (p.bgSat !== undefined) p.bgSat = clamp(p.bgSat, 0, 45)
  if (p.backupKeep !== undefined) p.backupKeep = Math.round(clamp(p.backupKeep, 1, 30))
  if (p.updateRepo !== undefined && p.updateRepo !== '' && !/^[\w.-]+\/[\w.-]+$/.test(p.updateRepo)) throw new Error('Репозиторий в формате владелец/имя')
  return p
}

const accountList = (): AccountList => ({ active: store.getSettings().activeAccount, list: store.accounts.read() })

export function registerIpc(getWindow: () => BrowserWindow | null): { send<K extends EventName>(event: K, payload: IpcEvents[K]): void } {
  const send = <K extends EventName>(event: K, payload: IpcEvents[K]) => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send(event, payload) }
  const session = new GameSession(send)
  const guard = async <T extends object>(fn: () => Promise<T>): Promise<{ ok: true } & T | { ok: false; error: string }> => {
    try { return { ok: true as const, ...(await fn()) } } catch (e) { return { ok: false as const, error: (e as Error).message } }
  }
  const instOf = (id: string): Instance => {
    const inst = store.instances.read().find(i => i.id === id)
    if (!inst) throw new Error('Сборка не найдена')
    return inst
  }
  const validId = (id: string): string => { if (!/^[\w-]{1,64}$/.test(id)) throw new Error('Недопустимый идентификатор'); return id }
  const progress = (p: Progress) => send('packs:progress', p)
  /** Создаёт сборку из распакованного описания и ставит файлы. */
  const importPack = async (inspected: ReturnType<typeof packs.inspectPack>, fallbackName: string): Promise<PackImportResult> => {
    const p = inspected.pack
    const name = (inspected.kind === 'curseforge' ? inspected.pack.name : inspected.pack.index.name) || fallbackName
    const list = store.instances.read().slice()
    const instance: Instance = { id: crypto.randomUUID(), name: String(name).slice(0, 40), mc: p.mc, loader: p.loader, loaderVersion: p.loaderVersion ?? undefined, created: Date.now(), lastPlayed: null, playedMs: 0 }
    const dir = path.join(store.gameRoot(), 'instances', instance.id)
    const res = inspected.kind === 'curseforge' ? await packs.applyCfPack(inspected.pack, dir, { onProgress: progress }) : await packs.applyMrPack(inspected.pack, dir, { onProgress: progress })
    store.instances.write([...list, instance])
    return { instance, ...res }
  }
  const handlers: Handlers = {
    'worlds:list': (id) => guard(async () => ({ worlds: backups.worlds(store.gameRoot(), validId(id)), backups: backups.backups(store.gameRoot(), id) })),
    'worlds:backup': (id, world) => guard(async () => ({ file: await backups.create(store.gameRoot(), validId(id), world, { keep: store.getSettings().backupKeep }) })),
    'worlds:restore': (id, file) => guard(async () => ({ world: await backups.restore(store.gameRoot(), validId(id), file) })),
    'worlds:deleteBackup': (id, file) => guard(async () => { backups.removeBackup(store.gameRoot(), validId(id), file); return { removed: true as const } }),
    'packs:import': () => guard(async () => {
      const r = await dialog.showOpenDialog({ title: 'Импорт сборки', properties: ['openFile'], filters: [{ name: 'Сборки Modrinth и CurseForge', extensions: ['mrpack', 'zip'] }] })
      const file = r.filePaths[0]
      if (r.canceled || !file) throw new Error('Отменено')
      return importPack(packs.inspectPack(file), path.basename(file).replace(/\.(mrpack|zip)$/i, ''))
    }),
    'packs:install': (projectId) => guard(async () => importPack({ kind: 'mrpack', pack: packs.readMrIndex(await packs.fetchMrPack(store.gameRoot(), projectId)) }, 'Сборка')),
    'packs:export': (id, opts) => guard(async () => {
      const inst = instOf(validId(id))
      const r = await dialog.showSaveDialog({ title: 'Экспорт сборки', defaultPath: `${inst.name}.mrpack`, filters: [{ name: 'Сборка Modrinth', extensions: ['mrpack'] }] })
      if (r.canceled || !r.filePath) throw new Error('Отменено')
      return { path: r.filePath, ...(await packs.exportMrPack(store.gameRoot(), inst, opts, r.filePath)) }
    }),
    'mods:search': (q) => guard(() => modrinth.search({ ...q, type: q.type && ['modpack', 'shader', 'resourcepack'].includes(q.type) ? q.type : 'mod' })),
    'mods:list': (id) => guard(async () => ({ mods: await mods.list(store.gameRoot(), validId(id)) })),
    'mods:toggle': (id, file) => guard(async () => ({ file: mods.toggle(store.gameRoot(), validId(id), file) })),
    'mods:remove': (id, file) => guard(async () => { mods.remove(store.gameRoot(), validId(id), file); return { removed: true as const } }),
    'mods:install': (id, projectId, type) => guard(async () => {
      const inst = instOf(validId(id))
      const root = store.gameRoot()
      const onProgress = (p: Progress) => send('mods:progress', p)
      if (type === 'shader' || type === 'resourcepack') {
        const plan = await modrinth.planFile(projectId, { mc: inst.mc })
        return { files: await mods.installPlan(root, id, plan, { onProgress, sub: type === 'shader' ? 'shaderpacks' : 'resourcepacks', ext: /\.zip$/i }) }
      }
      const have = new Set((await mods.list(root, id, { identify: true })).map(m => m.info?.projectId).filter((x): x is string => Boolean(x)))
      const plan = await modrinth.plan(projectId, { loader: inst.loader, mc: inst.mc }, have)
      return { files: await mods.installPlan(root, id, plan, { onProgress }) }
    }),
    'mods:updates': (id) => guard(async () => { const inst = instOf(validId(id)); return { updates: await mods.checkUpdates(store.gameRoot(), id, { loader: inst.loader, mc: inst.mc }) } }),
    'mods:update': (id, file, update) => guard(async () => ({ file: await mods.applyUpdate(store.gameRoot(), validId(id), file, update) })),
    'mc:play': (req) => session.play(req),
    'mc:cancel': () => session.cancel(),
    'mc:stop': () => session.stop(),
    'mc:state': () => session.state(),
    'game:status': (req) => gameStatus(req),
    'java:list': () => listJava(),
    'loader:versions': async (loader, mc) => { try { return { ok: true, versions: await loaderVersions(loader, mc) } } catch (e) { return { ok: false, error: (e as Error).message } } },
    'settings:get': () => store.getSettings(),
    'settings:set': (patch) => store.patchSettings(sanitizeSettings(patch)),
    'app:info': () => ({ version: app.getVersion(), platform: process.platform, dataDir: app.getPath('userData'), gameRoot: store.gameRoot(), memTotal: os.totalmem() }),
    'versions:list': async (force) => {
      try { return { ok: true, ...(await versions.list(store.gameRoot(), { force })) } } catch (e) { return { ok: false, error: (e as Error).message } }
    },
    'inst:list': () => store.instances.read(),
    'inst:save': (draft) => {
      const list = store.instances.read().slice()
      const idx = draft.id ? list.findIndex(x => x.id === draft.id) : -1
      if (draft.id && idx < 0) throw new Error('Сборка не найдена')
      const name = draft.name.trim().slice(0, 40)
      if (!name) throw new Error('Введите название сборки')
      if (idx >= 0) list[idx] = { ...list[idx]!, ...draft, name }
      else list.push({ loader: 'vanilla', created: Date.now(), lastPlayed: null, playedMs: 0, ...draft, name, id: crypto.randomUUID() } as Instance)
      return store.instances.write(list)
    },
    'inst:delete': (id) => store.instances.write(store.instances.read().filter(x => x.id !== id)),
    'acc:list': accountList,
    'acc:addOffline': (name) => {
      const n = name.replace(/[^\w]/g, '').slice(0, 16)
      if (n.length < 3) throw new Error('Ник: от 3 до 16 символов (латиница, цифры, _)')
      const acc: Account = { id: crypto.randomUUID(), type: 'offline', name: n }
      store.accounts.write([...store.accounts.read(), acc])
      if (!store.getSettings().activeAccount) store.patchSettings({ activeAccount: acc.id })
      return accountList()
    },
    'acc:setActive': (id) => { store.patchSettings({ activeAccount: id }); return accountList() },
    'acc:remove': (id) => {
      store.accounts.write(store.accounts.read().filter(a => a.id !== id))
      if (store.getSettings().activeAccount === id) store.patchSettings({ activeAccount: store.accounts.read()[0]?.id ?? null })
      return accountList()
    }
  }
  for (const channel of Object.keys(handlers) as ChannelName[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ipcMain.handle(channel, (_event, ...args: any[]) => (handlers[channel] as (...a: any[]) => unknown)(...args))
  }
  return { send }
}
