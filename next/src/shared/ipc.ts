// Единый типизированный контракт между главным процессом и интерфейсом.
// Каждый канал описан здесь один раз: аргументы и результат проверяются компилятором с обеих сторон.

export type ThemeMode = 'dark' | 'light' | 'auto'
export type LowPower = 'auto' | 'on' | 'off'
/** Новогоднее оформление: auto — только в праздничные дни. */
export type FestiveMode = 'auto' | 'on' | 'off'
export type Loader = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge'

export interface Settings {
  theme: ThemeMode
  accent: string
  bgHue: number
  bgSat: number
  themePreset: string | null
  language: 'ru' | 'en'
  username: string
  selectedVersion: string | null
  selectedLoader: Loader
  selectedInstance: string | null
  activeAccount: string | null
  autoRam: boolean
  ramMb: number
  /** Общие настройки запуска (у сборки могут быть свои). */
  javaPath: string | null
  jvmArgs: string
  /** Своя папка данных игры; пусто — внутри папки лаунчера. */
  gameDir: string
  hideOnLaunch: boolean
  autoBackup: boolean
  /** Слабый компьютер: при первом запуске сборки лаунчер сам включает лёгкие настройки графики */
  autoBoost: boolean
  /** Ставить мод скинов по сети в новые и импортированные сборки с загрузчиком модов */
  sleepMenu: boolean
  autoSkinMod: boolean
  backupKeep: number
  animations: boolean
  lowPower: LowPower
  festive: FestiveMode
  discordRpc: boolean
  /** Свой Application ID Discord; пусто — встроенный. */
  discordAppId: string
  updateRepo: string
  lastSeenVersion: string | null
  msClientId: string
  skinId: string | null
}

export type VersionType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha'
export interface VersionEntry { id: string; type: VersionType; releaseTime: string }
export interface VersionList { offline: boolean; latest: { release: string; snapshot: string }; versions: VersionEntry[] }

export type GfxProfile = 'low' | 'medium' | 'max'
export interface ResEntry { file: string; size: number; dir: boolean }

export interface Instance {
  id: string
  name: string
  mc: string
  loader: Loader
  loaderVersion?: string
  cover?: string
  icon?: string
  favorite?: boolean
  ramMb?: number
  jvmArgs?: string
  javaPath?: string
  gfx?: GfxProfile
  notes?: string
  servers?: ServerEntry[]
  created: number
  lastPlayed: number | null
  playedMs: number
}
export interface ServerEntry { name: string; address: string }
export interface ServerStatus { online: boolean; version: string; players: number; max: number; text: string; ms: number }
/** Что внутри кода для друзей; update — имя уже установленной сборки из этого же кода. */
export interface FriendCode { name: string; mc: string; loader: Loader; mods: number; missing: string[]; servers: ServerEntry[]; borya: boolean; update: string | null; instanceId: string | null; mcFrom: string | null }
export type InstanceDraft = Partial<Instance> & { name: string; mc: string }

export interface Account { id: string; type: 'offline' | 'microsoft'; name: string; uuid?: string; skinId?: string | null }
export interface Skin { id: string; name: string; data: string; slim: boolean }
export type AuthDone = ({ ok: true } & AccountList) | { ok: false; error: string }
export interface AccountList { active: string | null; list: Account[] }

export interface AppInfo { version: string; platform: string; dataDir: string; gameRoot: string; memTotal: number; /** В лаунчер встроен Client ID: вход через Microsoft в одну кнопку */ msBuiltin: boolean }

export interface Progress { percent: number; stage: string; speed: number; files: number; filesDone: number; bytesLeft: number }
export interface PlayRequest { instanceId: string | null; versionId: string; loader: Loader; loaderVersion?: string; repair?: boolean; /** Сразу зайти на этот сервер */ server?: string }
export type PlayState = { state: 'install' } | { state: 'play'; installed?: string } | { state: 'update'; installed: string; latest: string }
export interface GameState { busy: boolean; running: boolean; instanceId: string | null }
export interface JavaEntry { id: string; path: string; managed: boolean; major: number; version: string; is64: boolean }
export interface LoaderVersionEntry { version: string; stable: boolean }

export type ProjectType = 'mod' | 'modpack' | 'shader' | 'resourcepack'
export type SearchSort = 'relevance' | 'downloads' | 'follows' | 'newest' | 'updated'
export interface SearchQuery { query?: string; loader?: string; mc?: string; category?: string; sort?: SearchSort; offset?: number; limit?: number; type?: ProjectType }
export interface SearchHit {
  source: 'modrinth'; id: string; slug: string; title: string; description: string; author: string
  icon: string | null; downloads: number; follows: number; categories: string[]; versions: string[]; updated: string
}
export interface SearchResult { total: number; hits: SearchHit[] }
export interface ModInfo { projectId: string; versionId: string; title?: string; icon?: string | null; version: string; slug?: string }
export type ScanLevel = 'ok' | 'warn' | 'danger'
export interface ScanRow { file: string; level: ScanLevel; reasons: string[] }
export interface ShareScan { files: number; duplicates: number; saveable: number; alreadyShared: number }
export interface ShareResult { linked: number; saved: number; failed: number }
export interface BundledStatus { supported: boolean; reason: string | null; installed: boolean; enabled: boolean; file: string | null }
export interface SkinModStatus { supported: boolean; installed: boolean; enabled: boolean; file: string | null }
export interface ModDep { projectId: string; title: string; installed: boolean }
export interface DropResult { mods: string[]; imported: string[]; skipped: string[] }
export interface ModRow { file: string; enabled: boolean; size: number; sha1: string; info: ModInfo | null }
export interface ModUpdate { versionId: string; version: string; file: string; url: string; sha1: string; size: number; projectId: string }

export interface WorldEntry { name: string; modified: number }
export interface BackupEntry { file: string; world: string; time: number; size: number }
export interface ExportOptions { name?: string; version?: string; summary?: string; includeConfig?: boolean; includeResources?: boolean }
export interface PackImportResult { instance: Instance; files: number; overrides: number; failed: string[] }
export interface PackExportResult { path: string; linked: number; inArchive: number; config: number; size: number }

export interface FetchedSkin { name: string; slim: boolean; data: string }

export interface CrashSuspect { name: string; id: string; file?: string }
export interface CrashAnalysis { summary: string; hints: string[]; suspects: CrashSuspect[] }
/** Действия, которые ИИ может предложить; всё прочее лаунчер отбрасывает. */
export type AiAction =
  | { type: 'disable_mod'; file: string }
  | { type: 'set_ram'; mb: number }
  | { type: 'auto_java' }
  | { type: 'repair_files' }
  | { type: 'reset_jvm_args' }
  | { type: 'remove_config'; file: string }
export interface AiPlan { summary: string; steps: string[]; actions: AiAction[]; rejected: number }
/** Настройки ИИ для интерфейса: ключ наружу не отдаётся, пароль прокси скрыт. */
export interface AiSettings { baseUrl: string; model: string; proxy: string; keySet: boolean }
export interface AiSettingsPatch { baseUrl?: string; model?: string; proxy?: string; /** undefined — не менять, '' — удалить */ key?: string }
export type DiagStatus = 'ok' | 'warn' | 'err'
export interface DiagFix { type: 'repair'; versionId: string; loader: Loader; instanceId: string }
export interface DiagItem { id: string; name: string; status: DiagStatus; detail: string; fix?: DiagFix }
export type CleanCategory = 'versions' | 'libraries' | 'assets' | 'java' | 'cache'
export interface CleanItem { cat: CleanCategory; label: string; path: string; size: number }
export interface CleanScan { cats: Partial<Record<CleanCategory, { size: number; count: number }>>; total: number; items: CleanItem[] }
export interface UpdateInfo { available: boolean; version: string; notes: string; kind: 'asar' | 'exe' | null; size: number }

export interface ShotEntry { instanceId: string; file: string; time: number; size: number }

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string }

/** Каналы «запрос → ответ». */
export interface IpcChannels {
  'settings:get': { args: []; result: Settings }
  'settings:set': { args: [patch: Partial<Settings>]; result: Settings }
  'app:info': { args: []; result: AppInfo }
  /** Полное удаление лаунчера со всеми данными (после подтверждения в системном окне). */
  'app:uninstall': { args: []; result: { started: boolean } }
  'versions:list': { args: [force?: boolean]; result: Result<VersionList> }
  'inst:list': { args: []; result: Instance[] }
  'inst:save': { args: [draft: InstanceDraft]; result: Instance[] }
  'inst:delete': { args: [id: string, withFiles?: boolean]; result: Instance[] }
  'inst:duplicate': { args: [id: string]; result: Instance[] }
  'inst:openFolder': { args: [id: string]; result: boolean }
  'res:list': { args: [instId: string]; result: Result<{ resourcepack: ResEntry[]; shader: ResEntry[] }> }
  'res:remove': { args: [instId: string, kind: 'shader' | 'resourcepack', file: string]; result: Result<{ removed: true }> }
  'gfx:recommend': { args: []; result: { profile: GfxProfile; ramGb: number; cores: number } }
  'gfx:apply': { args: [instId: string, profile: GfxProfile]; result: Result<{ params: number; instances: Instance[] }> }
  'mc:play': { args: [req: PlayRequest]; result: Result<{ java: number }> }
  'game:repair': { args: [req: PlayRequest]; result: Result<{ repaired: true }> }
  'mc:cancel': { args: []; result: boolean }
  'mc:stop': { args: []; result: boolean }
  'mc:state': { args: []; result: GameState }
  'game:status': { args: [req: { versionId: string; loader: Loader; loaderVersion?: string }]; result: PlayState }
  'java:list': { args: []; result: JavaEntry[] }
  'loader:versions': { args: [loader: Loader, mc: string]; result: Result<{ versions: LoaderVersionEntry[] }> }
  'mods:search': { args: [q: SearchQuery]; result: Result<SearchResult> }
  'mods:list': { args: [instId: string]; result: Result<{ mods: ModRow[] }> }
  'mods:toggle': { args: [instId: string, file: string]; result: Result<{ file: string }> }
  'mods:remove': { args: [instId: string, file: string]; result: Result<{ removed: true }> }
  'mods:install': { args: [instId: string, projectId: string, type: ProjectType]; result: Result<{ files: string[] }> }
  'mods:scan': { args: [instId: string]; result: Result<{ rows: ScanRow[] }> }
  'mods:deps': { args: [instId: string]; result: Result<{ deps: Record<string, ModDep[]> }> }
  'drop:files': { args: [paths: string[]]; result: Result<DropResult> }
  'mods:updates': { args: [instId: string]; result: Result<{ updates: Record<string, ModUpdate> }> }
  'mods:update': { args: [instId: string, file: string, update: ModUpdate]; result: Result<{ file: string }> }
  'servers:set': { args: [instId: string, servers: ServerEntry[]]; result: Result<{ instances: Instance[] }> }
  'servers:ping': { args: [address: string]; result: Result<{ status: ServerStatus }> }
  'servers:network': { args: []; result: Result<{ radmin: string | null; lan: number | null }> }
  'friends:share': { args: [instId: string]; result: Result<{ code: string; mods: number; missing: string[] }> }
  'friends:preview': { args: [code: string]; result: Result<FriendCode> }
  'friends:join': { args: [code: string]; result: Result<{ instance: Instance; updated: boolean; added: number; removed: number; missing: string[]; lost: number }> }
  'worlds:list': { args: [instId: string]; result: Result<{ worlds: WorldEntry[]; backups: BackupEntry[] }> }
  'worlds:backup': { args: [instId: string, world: string]; result: Result<{ file: string }> }
  'worlds:restore': { args: [instId: string, file: string]; result: Result<{ world: string }> }
  'worlds:deleteBackup': { args: [instId: string, file: string]; result: Result<{ removed: true }> }
  'packs:import': { args: []; result: Result<PackImportResult> }
  'houseguide:open': { args: [mc: string]; result: Result<{ started: boolean }> }
  'packs:author': { args: [name: string, updateId?: string]; result: Result<PackImportResult> }
  'packs:install': { args: [projectId: string]; result: Result<PackImportResult> }
  'packs:export': { args: [instId: string, opts: ExportOptions]; result: Result<PackExportResult> }
  'skins:list': { args: []; result: Skin[] }
  'skins:add': { args: [name: string, data: string, slim: boolean]; result: Result<{ skin: Skin; list: Skin[] }> }
  'skins:delete': { args: [id: string]; result: Skin[] }
  'skins:rename': { args: [id: string, name: string]; result: Skin[] }
  'skins:model': { args: [id: string, slim: boolean]; result: Skin[] }
  'skins:fetch': { args: [nick: string]; result: Result<FetchedSkin> }
  'acc:setSkin': { args: [accountId: string, skinId: string | null]; result: AccountList }
  'acc:msLogin': { args: []; result: Result<{ url: string }> }
  'acc:msCancel': { args: []; result: boolean }
  'acc:checkClient': { args: [clientId: string]; result: Result<Record<string, never>> | { ok: true } }
  'diag:run': { args: []; result: Result<{ items: DiagItem[] }> }
  'skinmod:status': { args: [instId: string]; result: Result<{ status: SkinModStatus }> }
  'skinmod:install': { args: [instId: string]; result: Result<{ status: SkinModStatus }> }
  'skinmod:remove': { args: [instId: string]; result: Result<{ status: SkinModStatus }> }
  'borya:status': { args: [instId: string]; result: Result<{ status: BundledStatus }> }
  'borya:install': { args: [instId: string]; result: Result<{ status: BundledStatus }> }
  'borya:remove': { args: [instId: string]; result: Result<{ status: BundledStatus }> }
  'modswitch:status': { args: [instId: string]; result: Result<{ status: BundledStatus }> }
  'modswitch:install': { args: [instId: string]; result: Result<{ status: BundledStatus }> }
  'modswitch:remove': { args: [instId: string]; result: Result<{ status: BundledStatus }> }
  'share:scan': { args: []; result: Result<{ scan: ShareScan }> }
  'share:run': { args: []; result: Result<ShareResult> }
  'clean:scan': { args: []; result: Result<{ scan: CleanScan }> }
  'clean:run': { args: [categories: CleanCategory[]]; result: Result<{ freed: number; removed: number }> }
  'upd:check': { args: []; result: Result<{ info: UpdateInfo }> }
  'upd:download': { args: []; result: Result<{ version: string }> }
  'upd:apply': { args: []; result: Result<{ version: string }> }
  'shots:list': { args: []; result: ShotEntry[] }
  'shots:thumb': { args: [instId: string, file: string]; result: string | null }
  'shots:full': { args: [instId: string, file: string]; result: Result<{ src: string }> }
  'shots:delete': { args: [instId: string, file: string]; result: Result<{ removed: true }> }
  'shots:reveal': { args: [instId: string, file: string]; result: boolean }
  'ai:get': { args: []; result: AiSettings }
  'ai:set': { args: [patch: AiSettingsPatch]; result: Result<{ settings: AiSettings }> }
  'ai:test': { args: []; result: Result<{ reply: string }> }
  'ai:diagnose': { args: [instId: string]; result: Result<{ plan: AiPlan }> }
  'ai:apply': { args: [instId: string, actions: AiAction[]]; result: Result<{ done: string[]; failed: string[] }> }
  'acc:list': { args: []; result: AccountList }
  'acc:addOffline': { args: [name: string]; result: AccountList }
  'acc:setActive': { args: [id: string]; result: AccountList }
  'acc:remove': { args: [id: string]; result: AccountList }
}

/** События «главный процесс → интерфейс». */
export interface IpcEvents {
  'auth:done': AuthDone
  'acc:changed': AccountList
  'packs:progress': Progress
  'worlds:backup': { instanceId: string; made: string[] }
  'mods:progress': Progress
  'app:notice': { text: string }
  'mods:scanProgress': { instanceId: string; done: number; total: number }
  'mc:stats': { instanceId: string | null; ramMb: number; cpuPct: number }
  'mc:progress': Progress
  'mc:status': { state: 'preparing' | 'running' | 'exited'; instanceId: string | null; code?: number | null; error?: string; tail?: string[]; analysis?: CrashAnalysis | null; ram?: { mb: number; note: string | null } }
  'upd:progress': { got: number; total: number; pct: number }
}

export type ChannelName = keyof IpcChannels
export type EventName = keyof IpcEvents

/** API, которое preload отдаёт интерфейсу как `window.api`. */
export interface RendererApi {
  call<K extends ChannelName>(channel: K, ...args: IpcChannels[K]['args']): Promise<IpcChannels[K]['result']>
  pathFor(file: File): string
  on<K extends EventName>(event: K, cb: (payload: IpcEvents[K]) => void): () => void
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark', accent: '#8AA0D8', bgHue: 226, bgSat: 14, themePreset: 'sleep', language: 'ru', username: 'Steve',
  selectedVersion: null, selectedLoader: 'vanilla', selectedInstance: null, activeAccount: null,
  autoRam: true, ramMb: 4096, javaPath: null, jvmArgs: '', gameDir: '', hideOnLaunch: true, autoBackup: true, autoBoost: true, autoSkinMod: true, sleepMenu: true, backupKeep: 5, animations: true, lowPower: 'auto', festive: 'auto',
  discordRpc: true, discordAppId: '', updateRepo: 'theuniqu/sleep-mode-launcher', lastSeenVersion: null, msClientId: '', skinId: null
}
