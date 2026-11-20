import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import * as mr from '../src/main/engine/modrinth'
import * as mods from '../src/main/engine/mods'

const tmp: string[] = []
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-')); tmp.push(d); return d }
afterEach(() => { vi.unstubAllGlobals(); for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const ver = (id: string, project: string, deps: { project_id: string; version_id: string | null; dependency_type: string }[] = [], type = 'release') =>
  ({ id, project_id: project, name: `${project} ${id}`, version_number: '1.0', version_type: type, dependencies: deps,
    files: [{ filename: `${project}.jar`, url: `https://cdn.modrinth.com/${project}.jar`, size: 10, primary: true, hashes: { sha1: `sha-${project}`, sha512: `s512-${project}` } }] })

describe('Modrinth: план установки', () => {
  it('берёт релиз и тянет обязательные зависимости, необязательные пропускает', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      if (url.includes('/project/mod-a/version')) return json([ver('a-beta', 'mod-a', [], 'beta'), ver('a1', 'mod-a', [{ project_id: 'lib', version_id: null, dependency_type: 'required' }, { project_id: 'opt', version_id: null, dependency_type: 'optional' }])])
      if (url.includes('/project/lib/version')) return json([ver('lib1', 'lib')])
      throw new Error('неожиданный запрос ' + url)
    }))
    const plan = await mr.plan('mod-a', { loader: 'fabric', mc: '1.21.4' })
    expect(plan.map(p => [p.projectId, p.versionId, p.dependency])).toEqual([['mod-a', 'a1', false], ['lib', 'lib1', true]])
    expect(calls[0]).toContain('loaders=%5B%22fabric%22%5D')
    expect(calls[0]).toContain('game_versions=%5B%221.21.4%22%5D')
  })
  it('не ставит то, что уже стоит, и обрывает циклы зависимостей', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/project/a/version')) return json([ver('a1', 'a', [{ project_id: 'b', version_id: null, dependency_type: 'required' }])])
      if (url.includes('/project/b/version')) return json([ver('b1', 'b', [{ project_id: 'a', version_id: null, dependency_type: 'required' }])])
      throw new Error(url)
    }))
    expect((await mr.plan('a', {})).map(p => p.projectId)).toEqual(['a', 'b'])
    expect((await mr.plan('a', {}, new Set(['b']))).map(p => p.projectId)).toEqual(['a'])
  })
  it('понятная ошибка, если версии под загрузчик нет', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    await expect(mr.plan('x', { loader: 'forge', mc: '1.8' })).rejects.toThrow('Нет версии под forge 1.8')
  })
  it('updates возвращает только те моды, где хэш новой версии отличается', async () => {
    // у ver() sha1 файла = "sha-<проект>": ключ "sha-p1" совпадает с ним (обновления нет), "old-hash" — нет (есть новее)
    vi.stubGlobal('fetch', vi.fn(async () => json({ 'sha-p1': ver('v', 'p1'), 'old-hash': ver('v', 'p2') })))
    const r = await mr.updates(['sha-p1', 'old-hash'], { loader: 'fabric', mc: '1.21' })
    expect(Object.keys(r)).toEqual(['old-hash'])
    expect(r['old-hash']).toMatchObject({ projectId: 'p2', sha1: 'sha-p2', file: 'p2.jar' })
    expect(await mr.updates([], {})).toEqual({})
  })
})

describe('Моды сборки на диске', () => {
  let root = ''
  const inst = 'abc'
  beforeEach(() => {
    root = mkTmp()
    fs.mkdirSync(mods.modsDir(root, inst), { recursive: true })
    fs.writeFileSync(path.join(mods.modsDir(root, inst), 'sodium.jar'), 'sodium-bytes')
    fs.writeFileSync(path.join(mods.modsDir(root, inst), 'lithium.jar.disabled'), 'lithium-bytes')
    fs.writeFileSync(path.join(mods.modsDir(root, inst), 'readme.txt'), 'не мод')
  })
  it('list показывает только jar, состояние и sha1', async () => {
    const rows = await mods.list(root, inst, { identify: false })
    expect(rows.map(r => [r.file, r.enabled]).sort()).toEqual([['lithium.jar.disabled', false], ['sodium.jar', true]])
    expect(rows.find(r => r.file === 'sodium.jar')!.sha1).toBe(crypto.createHash('sha1').update('sodium-bytes').digest('hex'))
  })
  it('toggle включает и выключает мод, remove удаляет', () => {
    expect(mods.toggle(root, inst, 'sodium.jar')).toBe('sodium.jar.disabled')
    expect(mods.toggle(root, inst, 'sodium.jar.disabled')).toBe('sodium.jar')
    mods.remove(root, inst, 'sodium.jar')
    expect(fs.existsSync(path.join(mods.modsDir(root, inst), 'sodium.jar'))).toBe(false)
  })
  it('не даёт выйти из папки модов через имя файла', () => {
    expect(() => mods.toggle(root, inst, '../../secret.jar')).toThrow('Недопустимое имя файла')
    expect(() => mods.remove(root, inst, 'a/b.jar')).toThrow('Недопустимое имя файла')
    expect(() => mods.removeRes(root, inst, 'shader', '..')).toThrow('Недопустимое имя')
  })
  it('installPlan отвергает чужие источники и опасные имена до скачивания', async () => {
    const item = { file: 'x.jar', url: 'https://evil.example/x.jar', sha1: 'a', size: 1 }
    await expect(mods.installPlan(root, inst, [item])).rejects.toThrow('Недоверенный источник')
    await expect(mods.installPlan(root, inst, [{ ...item, file: '..\\x.jar', url: 'https://cdn.modrinth.com/x' }])).rejects.toThrow('Недопустимое имя файла')
    await expect(mods.installPlan(root, inst, [{ ...item, file: 'x.exe', url: 'https://cdn.modrinth.com/x' }])).rejects.toThrow('Недопустимое имя файла')
  })
})
