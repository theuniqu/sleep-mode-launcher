// Хранилище пользовательских данных: JSON-файлы в userData, запись атомарная (временный файл + переименование).
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_SETTINGS, type Account, type Instance, type Settings } from '@shared/ipc'

export interface JsonStore<T> { read(): T; write(value: T): T; file(): string }

export function jsonStore<T>(name: string, defaults: () => T, dir: () => string = () => app.getPath('userData')): JsonStore<T> {
  const file = () => path.join(dir(), name)
  let cache: T | null = null
  const read = (): T => {
    if (cache) return cache
    try { cache = JSON.parse(fs.readFileSync(file(), 'utf8')) as T } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { try { fs.copyFileSync(file(), file() + '.broken') } catch { /* нечего сохранять */ } }
      cache = defaults()
    }
    return cache
  }
  const write = (value: T): T => {
    cache = value
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    const tmp = file() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2))
    fs.renameSync(tmp, file())
    return value
  }
  return { read, write, file }
}

const settings = jsonStore<Settings>('settings.json', () => ({ ...DEFAULT_SETTINGS }))
export const instances = jsonStore<Instance[]>('instances.json', () => [])
export const accounts = jsonStore<Account[]>('accounts.json', () => [])

/** Настройки с добавленными значениями по умолчанию для новых полей. */
export const getSettings = (): Settings => ({ ...DEFAULT_SETTINGS, ...settings.read() })
export const patchSettings = (patch: Partial<Settings>): Settings => settings.write({ ...getSettings(), ...patch })
export const gameRoot = (): string => path.join(app.getPath('userData'), 'game')
