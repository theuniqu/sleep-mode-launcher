// Реестр IPC-обработчиков: типы каналов берутся из @shared/ipc, поэтому забытый или неверный канал не соберётся.
import { app, dialog, ipcMain, nativeImage, shell, type BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import * as shots from './engine/shots'
import * as instances from './engine/instances'
import { Presence } from './presence'
import { validAppId } from './engine/discord'
import os from 'node:os'
import type { PackImportResult, Progress, Account, AccountList, ChannelName, EventName, Instance, IpcChannels, IpcEvents, Settings } from '@shared/ipc'
import * as store from './store'
import * as versions from './engine/versions'
import { GameSession, gameStatus, listJava, loaderVersions } from './session'
import * as mods from './engine/mods'
import * as modrinth from './engine/modrinth'
import * as backups from './engine/backups'
import * as packs from './engine/packs'
import * as accountsSvc from './accounts'
import * as diag from './engine/diag'
import * as clean from './engine/clean'
import { UpdateService } from './update'
import * as ms from './engine/msauth'
import { fetchSkinByNick, parseSkinPng } from './engine/skins'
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
  if (p.discordAppId !== undefined) { p.discordAppId = p.discordAppId.trim(); if (p.discordAppId && !validAppId(p.discordAppId)) throw new Error('Application ID в Discord — число из 17–20 цифр') }
  if (p.gameDir !== undefined) { p.gameDir = p.gameDir.trim(); if (p.gameDir && !path.isAbsolute(p.gameDir)) throw new Error('Укажите полный путь к папке, например D:\\Games\\Minecraft') }
  if (p.javaPath !== undefined) { p.javaPath = p.javaPath?.trim() || null; if (p.javaPath && !/java(w)?(\.exe)?$/i.test(p.javaPath)) throw new Error('Укажите путь к java.exe') }
  if (p.jvmArgs !== undefined) p.jvmArgs = p.jvmArgs.slice(0, 1000)
  if (p.ramMb !== undefined) p.ramMb = Math.round(clamp(p.ramMb, 512, 65536))
  if (p.updateRepo !== undefined && p.updateRepo !== '' && !/^[\w.-]+\/[\w.-]+$/.test(p.updateRepo)) throw new Error('Репозиторий в формате владелец/имя')
  return p
}

const accountList = accountsSvc.publicList

export interface IpcHooks { gameStatus?: (s: IpcEvents['mc:status']) => void }

export function registerIpc(getWindow: () => BrowserWindow | null, quit: () => void = () => app.quit(), hooks: IpcHooks = {}): { send<K extends EventName>(event: K, payload: IpcEvents[K]): void; stop(): void } {
  const presence = new Presence()
  const send = <K extends EventName>(event: K, payload: IpcEvents[K]) => {
    if (event === 'mc:status') { presence.status(payload as IpcEvents['mc:status']); hooks.gameStatus?.(payload as IpcEvents['mc:status']) }
    const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send(event, payload)
  }
  const session = new GameSession(send, l => presence.line(l))
  setTimeout(() => presence.apply(), 1500)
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
  const updates = new UpdateService(send, quit)
  const cleanTargets = (): clean.CleanTarget[] => {
    const s = store.getSettings()
    const t: clean.CleanTarget[] = store.instances.read().map(i => ({ version: i.mc, loader: i.loader }))
    if (s.selectedVersion) t.push({ version: s.selectedVersion, loader: s.selectedLoader })
    return t
  }
  const skinList = () => store.skins.read()
  const thumbs = new Map<string, string>()
  const handlers: Handlers = {
    'diag:run': () => guard(async () => ({ items: await diag.run(store.gameRoot(), store.instances.read().map(i => ({ id: i.id, name: i.name, mc: i.mc, loader: i.loader }))) })),
    'clean:scan': () => guard(async () => ({ scan: await clean.scan(store.gameRoot(), cleanTargets()) })),
    'clean:run': (categories) => guard(() => clean.run(store.gameRoot(), cleanTargets(), categories)),
    'upd:check': () => guard(async () => ({ info: await updates.check() })),
    'upd:download': () => guard(() => updates.download()),
    'upd:apply': () => guard(() => updates.apply()),
    'shots:list': () => shots.list(store.gameRoot()),
    'shots:thumb': (id, file) => {
      const p = shots.resolve(store.gameRoot(), id, file)
      const hit = thumbs.get(p)
      if (hit) return hit
      const img = nativeImage.createFromPath(p)
      if (img.isEmpty()) return null
      const url = img.resize({ width: 420, quality: 'good' }).toDataURL()
      thumbs.set(p, url)
      if (thumbs.size > 300) thumbs.delete(thumbs.keys().next().value as string)
      return url
    },
    'shots:full': (id, file) => guard(async () => ({ src: `data:${shots.mime(file)};base64,${fs.readFileSync(shots.resolve(store.gameRoot(), id, file)).toString('base64')}` })),
    'shots:delete': (id, file) => guard(async () => { shots.remove(store.gameRoot(), id, file); thumbs.delete(shots.resolve(store.gameRoot(), id, file)); return { removed: true as const } }),
    'shots:reveal': (id, file) => { shell.showItemInFolder(shots.resolve(store.gameRoot(), id, file)); return true },
    'skins:list': () => skinList(),
    'skins:add': (name, data, slim) => guard(async () => {
      parseSkinPng(data)
      const skin = { id: crypto.randomUUID(), name: String(name || 'Скин').replace(/\.png$/i, '').trim().slice(0, 24) || 'Скин', data, slim: Boolean(slim) }
      const list = store.skins.write([...skinList(), skin].slice(-60))
      return { skin, list }
    }),
    'skins:delete': (id) => {
      store.accounts.write(store.accounts.read().map(a => (a.skinId === id ? { ...a, skinId: null } : a)))
      if (store.getSettings().skinId === id) store.patchSettings({ skinId: null })
      return store.skins.write(skinList().filter(s => s.id !== id))
    },
    'skins:rename': (id, name) => store.skins.write(skinList().map(s => (s.id === id ? { ...s, name: name.trim().slice(0, 24) || s.name } : s))),
    'skins:model': (id, slim) => store.skins.write(skinList().map(s => (s.id === id ? { ...s, slim } : s))),
    'skins:fetch': (nick) => guard(() => fetchSkinByNick(nick)),
    'acc:setSkin': (accountId, skinId) => accountsSvc.setSkin(accountId, skinId),
    'acc:msLogin': () => guard(() => accountsSvc.startLogin(url => void shell.openExternal(url), r => send('auth:done', r))),
    'acc:msCancel': () => accountsSvc.cancelLogin(),
    'acc:checkClient': async (clientId) => {
      const id = clientId.trim()
      if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: 'Client ID выглядит как GUID: 8-4-4-4-12 символов (например, 1a2b3c4d-…)' }
      try { await ms.startDeviceCode(id); return { ok: true } } catch (e) { return { ok: false, error: (e as Error).message } }
    },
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
    'game:repair': (req) => session.repair(req),
    'mc:cancel': () => session.cancel(),
    'mc:stop': () => session.stop(),
    'mc:state': () => session.state(),
    'game:status': (req) => gameStatus(req),
    'java:list': () => listJava(),
    'loader:versions': async (loader, mc) => { try { return { ok: true, versions: await loaderVersions(loader, mc) } } catch (e) { return { ok: false, error: (e as Error).message } } },
    'settings:get': () => store.getSettings(),
    'settings:set': (patch) => { const r = store.patchSettings(sanitizeSettings(patch)); if ('discordRpc' in patch || 'discordAppId' in patch) setImmediate(() => presence.apply()); return r },
    'app:info': () => ({ version: app.getVersion(), platform: process.platform, dataDir: app.getPath('userData'), gameRoot: store.gameRoot(), memTotal: os.totalmem() }),
    'versions:list': async (force) => {
      try { return { ok: true, ...(await versions.list(store.gameRoot(), { force })) } } catch (e) { return { ok: false, error: (e as Error).message } }
    },
    'inst:list': () => store.instances.read(),
    'inst:save': (draft) => {
      const list = store.instances.read().slice()
      const idx = draft.id ? list.findIndex(x => x.id === draft.id) : -1
      if (draft.id && idx < 0) throw new Error('Сборка не найдена')
      if (idx >= 0) {
        const old = list[idx]!
        // версию игры и загрузчик у существующей сборки без явной просьбы не меняем; null в черновике означает «сбросить»
        list[idx] = { ...old, ...instances.normalize(draft, old) }
      } else list.push({ created: Date.now(), lastPlayed: null, playedMs: 0, ...instances.normalize(draft), id: crypto.randomUUID() })
      return store.instances.write(list)
    },
    'inst:duplicate': (id) => store.instances.write(instances.duplicate(store.gameRoot(), store.instances.read(), validId(id), Date.now(), crypto.randomUUID())),
    'inst:delete': (id, withFiles) => {
      validId(id)
      if (withFiles) instances.removeFiles(store.gameRoot(), id)
      return store.instances.write(store.instances.read().filter(x => x.id !== id))
    },
    'inst:openFolder': (id) => { void shell.openPath(instances.openDir(store.gameRoot(), validId(id))); return true },
    'res:list': (id) => guard(async () => ({ resourcepack: instances.listRes(store.gameRoot(), validId(id), 'resourcepack'), shader: instances.listRes(store.gameRoot(), id, 'shader') })),
    'res:remove': (id, kind, file) => guard(async () => { instances.removeRes(store.gameRoot(), validId(id), kind, file); return { removed: true as const } }),
    'gfx:recommend': () => instances.recommend(),
    'gfx:apply': (id, profile) => guard(async () => {
      validId(id)
      const st = session.state()
      if (st.running && st.instanceId === id) throw new Error('Закройте игру: она перезапишет настройки при выходе')
      const params = instances.applyProfile(store.gameRoot(), id, profile)
      return { params, instances: store.instances.write(store.instances.read().map(x => (x.id === id ? { ...x, gfx: profile } : x))) }
    }),
    'acc:list': accountList,
    'acc:addOffline': (name) => accountsSvc.addOffline(name),
    'acc:setActive': (id) => accountsSvc.setActive(id),
    'acc:remove': (id) => accountsSvc.remove(id)
  }
  for (const channel of Object.keys(handlers) as ChannelName[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ipcMain.handle(channel, (_event, ...args: any[]) => (handlers[channel] as (...a: any[]) => unknown)(...args))
  }
  return { send, stop: () => presence.stop() }
}
