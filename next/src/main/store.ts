// Хранилище пользовательских данных: JSON-файлы в userData, запись атомарная (временный файл + переименование).
import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_SETTINGS, type Account, type Instance, type Settings, type Skin } from '@shared/ipc'

export interface JsonStore<T> { read(): T; write(value: T): T; file(): string }

export function jsonStore<T>(name: string, defaults: () => T, dir: () => string = () => app.getPath('userData')): JsonStore<T> {
  const file = () => path.join(dir(), name)
  let cache: T | null = null
  let seen = ''
  // Файл могла изменить другая копия лаунчера: сверяем отметку времени и размер, чтобы не затирать чужие записи устаревшим кэшем
  const stamp = (): string => { try { const s = fs.statSync(file()); return `${s.mtimeMs}:${s.size}` } catch { return '' } }
  const read = (): T => {
    if (cache && stamp() === seen) return cache
    cache = null
    try { cache = JSON.parse(fs.readFileSync(file(), 'utf8')) as T } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { try { fs.copyFileSync(file(), file() + '.broken') } catch { /* нечего сохранять */ } }
      cache = defaults()
    }
    seen = stamp()
    return cache
  }
  const write = (value: T): T => {
    cache = value
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    const tmp = file() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2))
    fs.renameSync(tmp, file())
    seen = stamp()
    return value
  }
  return { read, write, file }
}

const settings = jsonStore<Settings>('settings.json', () => ({ ...DEFAULT_SETTINGS }))
export const instances = jsonStore<Instance[]>('instances.json', () => [])
/** Аккаунт в хранилище: помимо публичных полей — зашифрованный refresh-токен Microsoft. */
export interface StoredAccount extends Account { refresh?: string }
export const accounts = jsonStore<StoredAccount[]>('accounts.json', () => [])
/** Настройки ИИ-помощника; ключ и прокси (в нём может быть пароль) хранятся зашифрованными. */
export interface AiStored { baseUrl: string; model: string; proxy: string; key: string }
export const ai = jsonStore<AiStored>('ai.json', () => ({ baseUrl: 'https://openrouter.ai/api/v1', model: '', proxy: '', key: '' }))
export const skins = jsonStore<Skin[]>('skins.json', () => [])

/** Секреты (токены) шифруются через Electron safeStorage (DPAPI на Windows). */
export const seal = (s: string): string => (!s ? '' : safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(s).toString('base64') : 'raw:' + Buffer.from(s).toString('base64'))
export const unseal = (s: string | undefined): string => {
  if (!s) return ''
  try { return s.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(s.slice(4), 'base64')) : Buffer.from(s.slice(4), 'base64').toString('utf8') } catch { return '' }
}

/** Настройки с добавленными значениями по умолчанию для новых полей. */
export const getSettings = (): Settings => ({ ...DEFAULT_SETTINGS, ...settings.read() })
export const patchSettings = (patch: Partial<Settings>): Settings => settings.write({ ...getSettings(), ...patch })
export const gameRoot = (): string => getSettings().gameDir || path.join(app.getPath('userData'), 'game')
