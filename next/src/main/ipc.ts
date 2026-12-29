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
import * as modscan from './engine/modscan'
import * as skinmod from './engine/skinmod'
import { borya, modSwitch } from './engine/bundledmod'
import * as aifix from './engine/aifix'
import * as crashEng from './engine/crash'
import { maskProxy, parseProxy } from './engine/aiproxy'
import * as shared from './engine/shared'
import * as moddeps from './engine/moddeps'
import * as modrinth from './engine/modrinth'
import * as backups from './engine/backups'
import * as packs from './engine/packs'
import * as accountsSvc from './accounts'
import * as diag from './engine/diag'
import * as clean from './engine/clean'
import { UpdateService } from './update'
import * as ms from './engine/msauth'
import { BUILTIN_MS_CLIENT_ID } from './msclient'
import { fetchSkinByNick, parseSkinPng } from './engine/skins'
import path from 'node:path'
import { startUninstall } from './uninstall'
import sleepFx from './bundled/sleepfx.mrpack?asset'
import { spawn as spawnWorkshop } from 'node:child_process'
import * as workshopJava from './engine/java'
import workshopJar from './bundled/houseguide-workshop.jar?asset'
import houseGuideFabric from './bundled/houseguide-fabric.mrpack?asset'
import houseGuideForge from './bundled/houseguide-forge.mrpack?asset'
import sleepAtmosphere from './bundled/sleep-atmosphere.mrpack?asset'
import sleepAdventures from './bundled/sleep-adventures.mrpack?asset'
import boryaJar from './bundled/borya.jar?asset'
import switchJar from './bundled/sleepswitch.jar?asset'

type Handlers = { [K in ChannelName]: (...args: IpcChannels[K]['args']) => IpcChannels[K]['result'] | Promise<IpcChannels[K]['result']> }

const ACCENT_RE = /^#[0-9a-f]{6}$/i
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo))

function sanitizeSettings(patch: Partial<Settings>): Partial<Settings> {
  const p = { ...patch }
  if (p.accent !== undefined && !ACCENT_RE.test(p.accent)) delete p.accent
  if (p.bgHue !== undefined) p.bgHue = clamp(p.bgHue, 0, 360)
  if (p.bgSat !== undefined) p.bgSat = clamp(p.bgSat, 0, 45)
  if (p.festive !== undefined && !['auto', 'on', 'off'].includes(p.festive)) delete p.festive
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
  const session = new GameSession(send, l => presence.line(l), () => { const w = getWindow(); return Boolean(w && !w.isDestroyed() && w.isVisible() && !w.isMinimized()) })
  setTimeout(() => presence.apply(), 1500)
  setTimeout(() => { void accountsSvc.syncLicenseSkin().then(changed => { if (changed) send('acc:changed', accountsSvc.publicList()) }) }, 2500)
  const guard = async <T extends object>(fn: () => Promise<T>): Promise<{ ok: true } & T | { ok: false; error: string }> => {
    try { return { ok: true as const, ...(await fn()) } } catch (e) { return { ok: false as const, error: (e as Error).message } }
  }
  const instOf = (id: string): Instance => {
    const inst = store.instances.read().find(i => i.id === id)
    if (!inst) throw new Error('Сборка не найдена')
    return inst
  }
  const aiPublic = () => { const a = store.ai.read(); return { baseUrl: a.baseUrl, model: a.model, proxy: maskProxy(store.unseal(a.proxy)), keySet: Boolean(store.unseal(a.key)) } }
  const aiConfig = (): aifix.AiConfig => { const a = store.ai.read(); return { baseUrl: a.baseUrl, model: a.model, key: store.unseal(a.key), proxy: store.unseal(a.proxy) } }
  const validId = (id: string): string => { if (!/^[\w-]{1,64}$/.test(id)) throw new Error('Недопустимый идентификатор'); return id }
  const progress = (p: Progress) => send('packs:progress', p)
  /** Создаёт сборку из распакованного описания и ставит файлы. */
  const importPack = async (inspected: ReturnType<typeof packs.inspectPack>, fallbackName: string, extra: Partial<Instance> = {}): Promise<PackImportResult> => {
    const p = inspected.pack
    const name = (inspected.kind === 'curseforge' ? inspected.pack.name : inspected.pack.index.name) || fallbackName
    const list = store.instances.read().slice()
    const instance: Instance = { id: crypto.randomUUID(), name: String(name).slice(0, 40), mc: p.mc, loader: p.loader, loaderVersion: p.loaderVersion ?? undefined, created: Date.now(), lastPlayed: null, playedMs: 0, ...extra }
    const dir = path.join(store.gameRoot(), 'instances', instance.id)
    let res: Awaited<ReturnType<typeof packs.applyMrPack>>
    try {
      res = inspected.kind === 'curseforge' ? await packs.applyCfPack(inspected.pack, dir, { onProgress: progress }) : await packs.applyMrPack(inspected.pack, dir, { onProgress: progress })
    } catch (e) {
      // сборка не дошла до списка: недоустановленную папку не оставляем
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
      throw e
    }
    store.instances.write([...list, instance])
    if (store.getSettings().autoSkinMod) void skinmod.autoInstall(store.gameRoot(), instance)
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
  const onlyRust = () => ({ ok: false as const, error: 'Доступно в новой версии лаунчера' })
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
    'acc:msLogin': () => guard(() => accountsSvc.startLogin(url => void shell.openExternal(url), r => {
      send('auth:done', r)
      const w = getWindow() // после входа возвращаем игрока из браузера в лаунчер
      if (r.ok && w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus() }
    })),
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
    // Авторские сборки лежат внутри лаунчера: ставятся одной кнопкой на странице «Авторские проекты»
    'houseguide:open': mc => guard(async () => {
      if (!/^[A-Za-z0-9_][A-Za-z0-9_.+ \-]{0,79}$/.test(mc)) throw new Error('Недопустимая версия')
      const root = store.gameRoot()
      const java = (await workshopJava.listInstalled(root)).find(j => j.major >= 8)
        ?? (await workshopJava.listSystem()).find(j => j.major >= 8) ?? await workshopJava.install(root, 21)
      const bytes = fs.readFileSync(workshopJar)
      const dir = path.join(root, 'cache', 'houseguide')
      fs.mkdirSync(dir, { recursive: true })
      const jar = path.join(dir, crypto.createHash('sha256').update(bytes).digest('hex') + '.jar')
      if (!fs.existsSync(jar) || !bytes.equals(fs.readFileSync(jar))) fs.writeFileSync(jar, bytes)
      const child = spawnWorkshop(java.path, ['-Xmx512m', '-jar', jar, mc], { windowsHide: true, stdio: 'ignore' })
      await new Promise<void>((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', () => reject(new Error('Не удалось открыть мастерскую HouseGuide')))
        setTimeout(resolve, 650)
      })
      child.unref()
      return { started: true }
    }),
    'packs:author': (name, updateId) => guard(async () => {
      const AUTHOR: Record<string, { file: string; icon: string }> = {
        'HouseGuide Fabric 1.21.1': { file: houseGuideFabric, icon: 'houseguide' },
        'HouseGuide Forge 1.12.2': { file: houseGuideForge, icon: 'houseguide' },
        SleepFX: { file: sleepFx, icon: 'bolt' },
        'Sleep Atmosphere': { file: sleepAtmosphere, icon: 'forest' },
        'Sleep Adventures': { file: sleepAdventures, icon: 'trail' }
      }
      const author = AUTHOR[name]
      if (!author) throw new Error('Неизвестная авторская сборка')
      if (!updateId && store.instances.read().some(i => i.name === name)) throw new Error('Эта сборка уже установлена')
      const tmp = path.join(app.getPath('temp'), `sml-author-${crypto.randomUUID()}.mrpack`)
      fs.copyFileSync(author.file, tmp)
      try {
        if (updateId) {
          const instance = instOf(validId(updateId))
          if (name !== 'SleepFX' || instance.name !== name || instance.mc !== '1.21.1' || instance.loader !== 'fabric')
            throw new Error('Для обновления нужна сборка SleepFX на Fabric 1.21.1')
          const dir = path.join(store.gameRoot(), 'instances', instance.id)
          const check = () => {
            if (session.state().busy) throw new Error('Сначала закройте игру')
            if (instOf(updateId).name !== name) throw new Error('Сборка изменилась')
          }
          check()
          const { updateSleepFx } = await import('./engine/updateSleepFx')
          return { instance, ...await updateSleepFx(dir, packs.readMrIndex(tmp), check, progress) }
        }
        return await importPack(packs.inspectPack(tmp), name, { name, icon: author.icon, favorite: true }) } finally { fs.rmSync(tmp, { force: true }) }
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
    'skinmod:status': (id) => guard(async () => ({ status: skinmod.status(store.gameRoot(), instOf(validId(id))) })),
    'skinmod:install': (id) => guard(async () => { const inst = instOf(validId(id)); await skinmod.install(store.gameRoot(), inst); return { status: skinmod.status(store.gameRoot(), inst) } }),
    'borya:status': (id) => guard(async () => ({ status: borya.status(store.gameRoot(), instOf(validId(id))) })),
    'borya:install': (id) => guard(async () => { const inst = instOf(validId(id)); await borya.install(store.gameRoot(), inst, boryaJar); return { status: borya.status(store.gameRoot(), inst) } }),
    'borya:remove': (id) => guard(async () => { const inst = instOf(validId(id)); borya.remove(store.gameRoot(), inst); return { status: borya.status(store.gameRoot(), inst) } }),
    'modswitch:status': (id) => guard(async () => ({ status: modSwitch.status(store.gameRoot(), instOf(validId(id))) })),
    'modswitch:install': (id) => guard(async () => { const inst = instOf(validId(id)); await modSwitch.install(store.gameRoot(), inst, switchJar); return { status: modSwitch.status(store.gameRoot(), inst) } }),
    'modswitch:remove': (id) => guard(async () => { const inst = instOf(validId(id)); modSwitch.remove(store.gameRoot(), inst); return { status: modSwitch.status(store.gameRoot(), inst) } }),
    'skinmod:remove': (id) => guard(async () => { const inst = instOf(validId(id)); skinmod.remove(store.gameRoot(), inst); return { status: skinmod.status(store.gameRoot(), inst) } }),
    'share:scan': () => guard(async () => ({ scan: await shared.scan(store.gameRoot()) })),
    // игра с друзьями сделана только в версии на Rust
    'servers:set': () => onlyRust(), 'servers:ping': () => onlyRust(), 'servers:network': () => onlyRust(),
    'friends:share': () => onlyRust(), 'friends:preview': () => onlyRust(), 'friends:join': () => onlyRust(),
    'share:run': () => guard(async () => shared.share(store.gameRoot())),
    'mods:scan': (id) => guard(async () => { validId(id); return { rows: await modscan.scan(store.gameRoot(), id, (done, total) => send('mods:scanProgress', { instanceId: id, done, total })) } }),
    'mods:deps': (id) => guard(async () => ({ deps: await moddeps.deps(store.gameRoot(), validId(id)) })),
    // Файлы, брошенные в окно: .jar — в моды выбранной сборки, .mrpack/.zip — установка сборки
    'drop:files': (paths) => guard(async () => {
      const out: { mods: string[]; imported: string[]; skipped: string[] } = { mods: [], imported: [], skipped: [] }
      for (const p of paths.slice(0, 40)) {
        if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.existsSync(p) || !fs.statSync(p).isFile()) { out.skipped.push(path.basename(String(p))); continue }
        const name = path.basename(p)
        if (/\.jar$/i.test(name)) {
          const id = store.getSettings().selectedInstance
          const inst = id ? store.instances.read().find(i => i.id === id) : null
          if (!inst || inst.loader === 'vanilla') throw new Error('Чтобы добавить мод, выберите сборку с загрузчиком (Fabric, Forge, NeoForge или Quilt)')
          const dir = mods.modsDir(store.gameRoot(), inst.id)
          fs.mkdirSync(dir, { recursive: true })
          fs.copyFileSync(p, path.join(dir, name))
          out.mods.push(name)
        } else if (/\.(mrpack|zip)$/i.test(name)) {
          try { out.imported.push((await importPack(packs.inspectPack(p), name.replace(/\.(mrpack|zip)$/i, ''))).instance.name) } catch { out.skipped.push(name) }
        } else out.skipped.push(name)
      }
      return out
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
    'app:uninstall': async () => {
      if (session.state().running) throw new Error('Сначала закройте игру')
      const r = await dialog.showMessageBox({ type: 'warning', title: 'Sleep Mode Launcher', message: 'Удалить Sleep Mode Launcher полностью?',
        detail: 'Будут удалены программа, ярлыки и все данные: сборки, миры, скриншоты, резервные копии, аккаунты, настройки и кэши. Вернуть их будет нельзя.',
        buttons: ['Удалить всё', 'Отмена'], defaultId: 1, cancelId: 1, noLink: true })
      if (r.response !== 0) return { started: false }
      await startUninstall(true, store.getSettings().gameDir || null)
      setTimeout(() => app.exit(0), 300)
      return { started: true }
    },
    'app:info': () => ({ version: app.getVersion(), platform: process.platform, dataDir: app.getPath('userData'), gameRoot: store.gameRoot(), memTotal: os.totalmem(), msBuiltin: Boolean(BUILTIN_MS_CLIENT_ID) }),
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
      } else {
        const fresh: Instance = { created: Date.now(), lastPlayed: null, playedMs: 0, ...instances.normalize(draft), id: crypto.randomUUID() }
        list.push(fresh)
        if (store.getSettings().autoSkinMod) void skinmod.autoInstall(store.gameRoot(), fresh)
      }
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
    'ai:get': () => aiPublic(),
    'ai:set': (patch) => guard(async () => {
      const cur = store.ai.read()
      const next = { ...cur }
      if (patch.baseUrl !== undefined) { const b = patch.baseUrl.trim().replace(/\/+$/, ''); if (b) { const u = new URL(b); if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error('Адрес ИИ должен начинаться с https://') } next.baseUrl = b }
      if (patch.model !== undefined) next.model = patch.model.trim().slice(0, 120)
      if (patch.proxy !== undefined) { const p = patch.proxy.trim(); if (p) parseProxy(p); next.proxy = store.seal(p) }
      if (patch.key !== undefined) next.key = store.seal(patch.key.trim())
      store.ai.write(next)
      return { settings: aiPublic() }
    }),
    'ai:test': () => guard(async () => ({ reply: (await aifix.chat(aiConfig(), [{ role: 'user', content: 'Ответь одним словом: готов' }])).slice(0, 80) })),
    'ai:diagnose': (id) => guard(async () => {
      const inst = instOf(validId(id))
      const dir = path.join(store.gameRoot(), 'instances', inst.id)
      const ls = (sub: string) => { try { return fs.readdirSync(path.join(dir, sub)).filter(f => !f.startsWith('.')) } catch { return [] as string[] } }
      const ctx: aifix.AiContext = { modFiles: ls('mods').filter(f => /\.jar$/i.test(f)), configFiles: ls('config').filter(f => fs.statSync(path.join(dir, 'config', f)).isFile()), totalRamMb: Math.round(os.totalmem() / 1048576), ramMb: inst.ramMb, mc: inst.mc, loader: inst.loader, username: store.getSettings().username }
      const log = crashEng.collect(dir, 0)
      if (!log.trim()) throw new Error('Нет лога или отчёта о краше для этой сборки')
      return { plan: await aifix.diagnose(aiConfig(), log, ctx) }
    }),
    'ai:apply': (id, actions) => guard(async () => {
      const inst = instOf(validId(id))
      const root = store.gameRoot()
      const dir = path.join(root, 'instances', inst.id)
      const ls = (sub: string) => { try { return fs.readdirSync(path.join(dir, sub)) } catch { return [] as string[] } }
      // повторная проверка: интерфейсу не доверяем
      const ctx: aifix.AiContext = { modFiles: ls('mods'), configFiles: ls('config'), totalRamMb: Math.round(os.totalmem() / 1048576), mc: inst.mc, loader: inst.loader }
      const plan = aifix.validatePlan({ actions }, ctx)
      const done: string[] = []; const failed: string[] = []
      const patchInst = (p: Partial<Instance>) => store.instances.write(store.instances.read().map(x => x.id === inst.id ? { ...x, ...p } : x))
      for (const a of plan.actions) {
        try {
          if (a.type === 'disable_mod') { mods.toggle(root, inst.id, a.file); done.push(`Мод ${a.file} отключён`) }
          else if (a.type === 'set_ram') { patchInst({ ramMb: a.mb }); done.push(`Память сборки: ${a.mb} МБ`) }
          else if (a.type === 'auto_java') { patchInst({ javaPath: undefined }); done.push('Java выбирается автоматически') }
          else if (a.type === 'reset_jvm_args') { patchInst({ jvmArgs: '' }); done.push('Свои JVM-аргументы убраны') }
          else if (a.type === 'remove_config') { const f = path.join(dir, 'config', a.file); fs.renameSync(f, `${f}.bak-${Date.now()}`); done.push(`Конфиг ${a.file} убран (копия .bak)`) }
          else if (a.type === 'repair_files') { const r = await session.repair({ instanceId: inst.id, versionId: inst.mc, loader: inst.loader, loaderVersion: inst.loaderVersion }); if (r.ok) done.push('Файлы игры проверены'); else failed.push('Проверка файлов: ' + r.error) }
        } catch (e) { failed.push(`${a.type}: ${(e as Error).message}`) }
      }
      return { done, failed: failed.concat(plan.rejected ? [`Отклонено лаунчером: ${plan.rejected}`] : []) }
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
