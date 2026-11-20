// Единый типизированный контракт между главным процессом и интерфейсом.
// Каждый канал описан здесь один раз: аргументы и результат проверяются компилятором с обеих сторон.

export type ThemeMode = 'dark' | 'light' | 'auto'
export type LowPower = 'auto' | 'on' | 'off'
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
  hideOnLaunch: boolean
  autoBackup: boolean
  backupKeep: number
  animations: boolean
  lowPower: LowPower
  discordRpc: boolean
  updateRepo: string
  lastSeenVersion: string | null
}

export type VersionType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha'
export interface VersionEntry { id: string; type: VersionType; releaseTime: string }
export interface VersionList { offline: boolean; latest: { release: string; snapshot: string }; versions: VersionEntry[] }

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
  created: number
  lastPlayed: number | null
  playedMs: number
}
export type InstanceDraft = Partial<Instance> & { name: string; mc: string }

export interface Account { id: string; type: 'offline' | 'microsoft'; name: string; uuid?: string; skinId?: string }
export interface AccountList { active: string | null; list: Account[] }

export interface AppInfo { version: string; platform: string; dataDir: string; gameRoot: string; memTotal: number }

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string }

/** Каналы «запрос → ответ». */
export interface IpcChannels {
  'settings:get': { args: []; result: Settings }
  'settings:set': { args: [patch: Partial<Settings>]; result: Settings }
  'app:info': { args: []; result: AppInfo }
  'versions:list': { args: [force?: boolean]; result: Result<VersionList> }
  'inst:list': { args: []; result: Instance[] }
  'inst:save': { args: [draft: InstanceDraft]; result: Instance[] }
  'inst:delete': { args: [id: string]; result: Instance[] }
  'acc:list': { args: []; result: AccountList }
  'acc:addOffline': { args: [name: string]; result: AccountList }
  'acc:setActive': { args: [id: string]; result: AccountList }
  'acc:remove': { args: [id: string]; result: AccountList }
}

/** События «главный процесс → интерфейс». */
export interface IpcEvents {
  'mc:status': { state: 'preparing' | 'running' | 'exited'; instanceId: string | null }
  'upd:progress': { got: number; total: number; pct: number }
}

export type ChannelName = keyof IpcChannels
export type EventName = keyof IpcEvents

/** API, которое preload отдаёт интерфейсу как `window.api`. */
export interface RendererApi {
  call<K extends ChannelName>(channel: K, ...args: IpcChannels[K]['args']): Promise<IpcChannels[K]['result']>
  on<K extends EventName>(event: K, cb: (payload: IpcEvents[K]) => void): () => void
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark', accent: '#D2A6D4', bgHue: 300, bgSat: 8, themePreset: 'helios', language: 'ru', username: 'Steve',
  selectedVersion: null, selectedLoader: 'vanilla', selectedInstance: null, activeAccount: null,
  autoRam: true, ramMb: 4096, hideOnLaunch: true, autoBackup: true, backupKeep: 5, animations: true, lowPower: 'auto',
  discordRpc: true, updateRepo: 'theuniqu/sleep-mode-launcher', lastSeenVersion: null
}
