import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BACKUP_DIR, migrateData, migrateInstance } from '../src/main/engine/migrate'

const tmp: string[] = []
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-mig-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

// запись в том виде, как её писала версия 2.x (core clean() в ipc.js)
const OLD = { id: 'a1', name: 'Выживание', icon: 'cube', version: '1.20.1', loader: 'fabric', loaderVersion: '0.15.0', ramMb: null, javaPath: null, jvmArgs: '', favorite: true, cover: 'night', notes: 'x', created: 1700000000000, playedMs: 5000, lastPlayed: 1700000100000 }

describe('миграция данных 2.x → 3.0', () => {
  it('version → mc, старые поля и остальные данные сохраняются', () => {
    const m = migrateInstance(OLD)!
    expect(m.changed).toBe(true)
    expect(m.value).toMatchObject({ mc: '1.20.1', version: '1.20.1', loader: 'fabric', loaderVersion: '0.15.0', playedMs: 5000, lastPlayed: 1700000100000, favorite: true, cover: 'night', notes: 'x' })
  })
  it('уже новая запись не меняется; мусор отбрасывается; неизвестный загрузчик → vanilla', () => {
    expect(migrateInstance({ ...OLD, mc: '1.20.1' })!.changed).toBe(false)
    expect(migrateInstance({ id: 'x', name: 'без версии' })).toBeNull()
    expect(migrateInstance('строка')).toBeNull()
    expect(migrateInstance({ id: 'x', version: '1.8.9', loader: 'liteloader' })!.value['loader']).toBe('vanilla')
  })
  it('файл: преобразует, делает резервную копию один раз, повторный запуск ничего не меняет', () => {
    const dir = mk()
    fs.writeFileSync(path.join(dir, 'instances.json'), JSON.stringify([OLD, { id: 'junk' }]))
    fs.writeFileSync(path.join(dir, 'settings.json'), '{"accent":"#3DDC97"}')
    const r = migrateData(dir)
    expect(r).toEqual({ migrated: 1, dropped: 1, backedUp: true })
    const now = JSON.parse(fs.readFileSync(path.join(dir, 'instances.json'), 'utf8'))
    expect(now).toHaveLength(1); expect(now[0].mc).toBe('1.20.1')
    const saved = JSON.parse(fs.readFileSync(path.join(dir, BACKUP_DIR, 'instances.json'), 'utf8'))
    expect(saved).toHaveLength(2); expect(saved[0].mc).toBeUndefined() // в копии — как было
    expect(fs.readFileSync(path.join(dir, BACKUP_DIR, 'settings.json'), 'utf8')).toContain('3DDC97')
    expect(migrateData(dir)).toEqual({ migrated: 0, dropped: 0, backedUp: false })
  })
  it('нет файла, пустой список или повреждённый JSON — ничего не происходит', () => {
    const dir = mk()
    expect(migrateData(dir).migrated).toBe(0)
    fs.writeFileSync(path.join(dir, 'instances.json'), '[]'); expect(migrateData(dir)).toEqual({ migrated: 0, dropped: 0, backedUp: false })
    fs.writeFileSync(path.join(dir, 'instances.json'), '{oops'); expect(migrateData(dir).backedUp).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'instances.json'), 'utf8')).toBe('{oops')
  })
})
