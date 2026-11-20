// Реестр IPC-обработчиков: типы каналов берутся из @shared/ipc, поэтому забытый или неверный канал не соберётся.
import { app, ipcMain, type BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import os from 'node:os'
import type { Progress, Account, AccountList, ChannelName, EventName, Instance, IpcChannels, IpcEvents, Settings } from '@shared/ipc'
import * as store from './store'
import * as versions from './engine/versions'
import { GameSession, gameStatus, listJava, loaderVersions } from './session'
import * as mods from './engine/mods'
import * as modrinth from './engine/modrinth'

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
  const handlers: Handlers = {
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
