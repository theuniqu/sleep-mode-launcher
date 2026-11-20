import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Instance } from '../src/shared/ipc'
import * as inst from '../src/main/engine/instances'

const tmp: string[] = []
const mkRoot = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-inst-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) })
const put = (root: string, rel: string, data = 'x') => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data) }
const base: Instance = { id: 'a', name: 'Мир', mc: '1.20.1', loader: 'fabric', created: 1, lastPlayed: 5, playedMs: 100, favorite: true }

describe('нормализация сборки', () => {
  it('ограничивает значения и отбрасывает недопустимые', () => {
    const n = inst.normalize({ name: '  ' + 'я'.repeat(60), mc: '1.21', loader: 'liteloader' as never, icon: '../x', cover: 'night', ramMb: 99999999, gfx: 'ultra' as never, jvmArgs: '', notes: 'q' })
    expect(n.name).toHaveLength(40); expect(n.loader).toBe('vanilla'); expect(n.icon).toBe('cube'); expect(n.cover).toBe('night')
    expect(n.ramMb).toBe(65536); expect(n.gfx).toBeUndefined(); expect(n.jvmArgs).toBeUndefined(); expect(n.notes).toBe('q')
    expect(inst.normalize({ ramMb: 100 } as never, base).ramMb).toBe(512)
  })
  it('обязательны название и версия; частичное изменение берёт остальное из существующей сборки', () => {
    expect(() => inst.normalize({ name: '', mc: '1.21' })).toThrow('название')
    expect(() => inst.normalize({ name: 'x', mc: '' })).toThrow('версию')
    const n = inst.normalize({ favorite: false }, base)
    expect(n).toMatchObject({ name: 'Мир', mc: '1.20.1', loader: 'fabric', favorite: false })
  })
})

describe('копирование и удаление', () => {
  it('копия сборки: файлы без логов и скриншотов, статистика обнулена, избранное снято', () => {
    const root = mkRoot()
    put(root, 'instances/a/mods/m.jar'); put(root, 'instances/a/saves/W/level.dat'); put(root, 'instances/a/logs/latest.log'); put(root, 'instances/a/screenshots/1.png')
    const list = inst.duplicate(root, [base], 'a', 1000, 'b')
    expect(list).toHaveLength(2)
    expect(list[1]).toMatchObject({ id: 'b', name: 'Мир копия', playedMs: 0, lastPlayed: null, favorite: false, mc: '1.20.1', created: 1000 })
    expect(fs.existsSync(path.join(root, 'instances/b/mods/m.jar'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'instances/b/saves/W/level.dat'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'instances/b/logs'))).toBe(false); expect(fs.existsSync(path.join(root, 'instances/b/screenshots'))).toBe(false)
    expect(() => inst.duplicate(root, [base], 'нет')).toThrow('не найдена')
  })
  it('удаление файлов; недопустимый id отклоняется', () => {
    const root = mkRoot(); put(root, 'instances/a/mods/m.jar')
    inst.removeFiles(root, 'a'); expect(fs.existsSync(path.join(root, 'instances/a'))).toBe(false)
    expect(() => inst.removeFiles(root, '../x')).toThrow()
  })
})

describe('ресурсы', () => {
  it('список шейдеров и текстур, удаление только по безопасному имени', () => {
    const root = mkRoot(); put(root, 'instances/a/shaderpacks/s.zip', 'abc'); put(root, 'instances/a/resourcepacks/pack/pack.mcmeta')
    expect(inst.listRes(root, 'a', 'shader')).toEqual([{ file: 's.zip', size: 3, dir: false }])
    expect(inst.listRes(root, 'a', 'resourcepack')).toEqual([{ file: 'pack', size: 0, dir: true }])
    expect(inst.listRes(root, 'zzz', 'shader')).toEqual([])
    for (const bad of ['..', '../x', 'a/b', '']) expect(() => inst.removeRes(root, 'a', 'shader', bad)).toThrow()
    inst.removeRes(root, 'a', 'shader', 's.zip'); expect(inst.listRes(root, 'a', 'shader')).toEqual([])
  })
})

describe('профили графики', () => {
  it('рекомендация по железу', () => {
    expect(inst.recommend(4, 8).profile).toBe('low'); expect(inst.recommend(32, 4).profile).toBe('low'); expect(inst.recommend(16, 6).profile).toBe('medium')
    expect(inst.recommend(12, 12).profile).toBe('medium'); expect(inst.recommend(32, 16).profile).toBe('max')
  })
  it('options.txt: свои строки профиля заменяются, чужие остаются, недостающие добавляются', () => {
    const root = mkRoot(); put(root, 'instances/a/options.txt', 'lang:ru_ru\r\nrenderDistance:32\r\nmaxFps:260\r\n')
    expect(inst.applyProfile(root, 'a', 'low')).toBe(12)
    const t = fs.readFileSync(path.join(root, 'instances/a/options.txt'), 'utf8').split('\n')
    expect(t).toContain('lang:ru_ru'); expect(t).toContain('renderDistance:6'); expect(t).toContain('maxFps:60'); expect(t).toContain('particles:2')
    expect(t.filter(l => l.startsWith('renderDistance:'))).toHaveLength(1)
    expect(() => inst.applyProfile(root, 'a', 'ultra' as never)).toThrow()
    const fresh = mkRoot(); inst.applyProfile(fresh, 'b', 'max'); expect(fs.readFileSync(path.join(fresh, 'instances/b/options.txt'), 'utf8')).toContain('renderDistance:20')
  })
})
