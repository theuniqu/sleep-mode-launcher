import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import AdmZip from 'adm-zip'
import * as backups from '../src/main/engine/backups'
import * as packs from '../src/main/engine/packs'

const tmp: string[] = []
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-')); tmp.push(d); return d }
afterEach(() => { vi.unstubAllGlobals(); for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) })
const sha1 = (b: Buffer | string) => crypto.createHash('sha1').update(b).digest('hex')
const sha512 = (b: Buffer | string) => crypto.createHash('sha512').update(b).digest('hex')

function makeWorld(root: string, inst: string, name: string, content = 'level-v1') {
  const w = path.join(backups.savesDir(root, inst), name)
  fs.mkdirSync(path.join(w, 'region'), { recursive: true })
  fs.writeFileSync(path.join(w, 'level.dat'), content)
  fs.writeFileSync(path.join(w, 'region', 'r.0.0.mca'), 'chunk-data')
  return w
}

describe('резервные копии миров (настоящий tar)', () => {
  it('копия мира с русским названием создаётся, содержит файлы и восстанавливается', async () => {
    const root = mkTmp()
    const w = makeWorld(root, 'i1', 'Мой мир 🌍')
    const file = await backups.create(root, 'i1', 'Мой мир 🌍')
    expect(file).toMatch(/^Мой мир 🌍__\d{8}-\d{6}\.zip$/)
    expect(backups.backups(root, 'i1')).toHaveLength(1)
    const zip = new AdmZip(path.join(backups.backupsDir(root, 'i1'), file))
    expect(zip.getEntries().map(e => e.entryName.replace(/^\.\//, ''))).toEqual(expect.arrayContaining(['level.dat', 'region/r.0.0.mca']))
    fs.writeFileSync(path.join(w, 'level.dat'), 'испорчено'); fs.rmSync(path.join(w, 'region'), { recursive: true })
    await backups.restore(root, 'i1', file)
    expect(fs.readFileSync(path.join(w, 'level.dat'), 'utf8')).toBe('level-v1')
    expect(fs.existsSync(path.join(w, 'region', 'r.0.0.mca'))).toBe(true)
    expect(backups.backups(root, 'i1').length).toBe(2) // страховочная копия перед восстановлением
  }, 30_000)
  it('keep ограничивает число копий одного мира, имена не затирают друг друга', async () => {
    const root = mkTmp(); makeWorld(root, 'i1', 'World')
    for (let i = 0; i < 4; i++) await backups.create(root, 'i1', 'World', { keep: 2 })
    expect(backups.backups(root, 'i1')).toHaveLength(2)
  }, 30_000)
  it('autoBackup копирует только изменившиеся миры', async () => {
    const root = mkTmp(); makeWorld(root, 'i1', 'A'); makeWorld(root, 'i1', 'B')
    expect((await backups.autoBackup(root, 'i1')).length).toBe(2)
    expect(await backups.autoBackup(root, 'i1')).toEqual([])
  }, 30_000)
  it('отвергает опасные имена и несуществующие миры', async () => {
    const root = mkTmp()
    await expect(backups.create(root, 'i1', '../evil')).rejects.toThrow('Недопустимое имя')
    await expect(backups.create(root, 'i1', 'нет')).rejects.toThrow('Мир не найден')
    expect(() => backups.removeBackup(root, 'i1', '..\\x.zip')).toThrow('Недопустимое имя')
  })
})

describe('сборки: пути и разбор', () => {
  it('inside не выпускает за пределы каталога сборки', () => {
    const base = path.resolve('/tmp/inst')
    expect(packs.inside(base, 'mods/a.jar')).toBe(path.join(base, 'mods', 'a.jar'))
    for (const bad of ['../x', '..\\x', '/etc/passwd', 'C:\\Windows\\x', 'mods/../../x']) expect(() => packs.inside(base, bad), bad).toThrow('Недопустимый путь')
  })
  it('readMrIndex понимает загрузчик и версию игры, требует индекс', () => {
    const dir = mkTmp(); const f = path.join(dir, 'p.mrpack'); const z = new AdmZip()
    z.addFile('modrinth.index.json', Buffer.from(JSON.stringify({ name: 'Пак', files: [], dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.16.9' } })))
    z.writeZip(f)
    const p = packs.readMrIndex(f)
    expect([p.mc, p.loader, p.loaderVersion]).toEqual(['1.21.1', 'fabric', '0.16.9'])
    const empty = path.join(dir, 'e.mrpack'); new AdmZip().writeZip(empty)
    expect(() => packs.readMrIndex(empty)).toThrow('modrinth.index.json')
  })
  it('readCfManifest и isCurseForgePack различают формат CurseForge', () => {
    const dir = mkTmp(); const f = path.join(dir, 'cf.zip'); const z = new AdmZip()
    z.addFile('manifest.json', Buffer.from(JSON.stringify({ manifestType: 'minecraftModpack', name: 'CF', version: '1', overrides: 'overrides', minecraft: { version: '1.20.1', modLoaders: [{ id: 'forge-47.2.0', primary: true }] }, files: [{ projectID: 1, fileID: 2, required: true }, { projectID: 3, fileID: 4, required: false }] })))
    z.writeZip(f)
    expect(packs.isCurseForgePack(f)).toBe(true)
    const m = packs.readCfManifest(f)
    expect([m.mc, m.loader, m.loaderVersion, m.files.length]).toEqual(['1.20.1', 'forge', '47.2.0', 1])
    expect(packs.inspectPack(f).kind).toBe('curseforge')
  })
})

describe('установка и экспорт .mrpack', () => {
  it('applyMrPack качает файлы с проверкой sha1 и кладёт overrides; чужой хост и подмена пути отвергаются', async () => {
    const jar = Buffer.from('jar-bytes')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(jar)))
    const dir = mkTmp(); const f = path.join(dir, 'p.mrpack'); const z = new AdmZip()
    z.addFile('modrinth.index.json', Buffer.from(JSON.stringify({ name: 'P', dependencies: { minecraft: '1.21' }, files: [{ path: 'mods/a.jar', hashes: { sha1: sha1(jar) }, downloads: ['https://cdn.modrinth.com/a.jar'], fileSize: jar.length }] })))
    z.addFile('overrides/config/x.toml', Buffer.from('a=1'))
    z.writeZip(f)
    const inst = path.join(dir, 'inst')
    const res = await packs.applyMrPack(packs.readMrIndex(f), inst)
    expect(res).toMatchObject({ files: 1, overrides: 1 })
    expect(fs.readFileSync(path.join(inst, 'mods', 'a.jar'))).toEqual(jar)
    expect(fs.readFileSync(path.join(inst, 'config', 'x.toml'), 'utf8')).toBe('a=1')

    const evil = (mut: object): packs.MrPack => ({ zip: new AdmZip(), mc: '1', loader: 'vanilla', loaderVersion: null, index: { files: [{ path: 'mods/b.jar', hashes: { sha1: 'x' }, downloads: ['https://cdn.modrinth.com/b.jar'], fileSize: 1, ...mut }] } })
    await expect(packs.applyMrPack(evil({ downloads: ['https://evil.example/b.jar'] }), mkTmp())).rejects.toThrow('доверенного источника')
    await expect(packs.applyMrPack(evil({ path: '../../out.jar' }), mkTmp())).rejects.toThrow('Недопустимый путь')
  })
  it('exportMrPack: найденные на Modrinth моды идут ссылками, остальное и config — в архив', async () => {
    const root = mkTmp(); const idir = path.join(root, 'instances', 'i1')
    fs.mkdirSync(path.join(idir, 'mods'), { recursive: true }); fs.mkdirSync(path.join(idir, 'config'), { recursive: true })
    const known = Buffer.from('known-mod'); const own = Buffer.from('own-mod')
    fs.writeFileSync(path.join(idir, 'mods', 'known.jar'), known); fs.writeFileSync(path.join(idir, 'mods', 'own.jar'), own)
    fs.writeFileSync(path.join(idir, 'config', 'a.toml'), 'k=v')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ [sha1(known)]: { id: 'v', project_id: 'p', name: 'n', version_number: '1', version_type: 'release', files: [{ filename: 'known.jar', url: 'https://cdn.modrinth.com/known.jar', size: known.length, hashes: { sha1: sha1(known), sha512: sha512(known) } }] } }), { status: 200 })))
    const out = path.join(root, 'out.mrpack')
    const r = await packs.exportMrPack(root, { id: 'i1', name: 'Моя сборка', mc: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9' }, { includeConfig: true }, out)
    expect(r).toMatchObject({ linked: 1, inArchive: 1, config: 1 })
    const zip = new AdmZip(out)
    const index = JSON.parse(zip.readAsText('modrinth.index.json')) as { name: string; files: { path: string; downloads: string[] }[]; dependencies: Record<string, string> }
    expect(index.name).toBe('Моя сборка'); expect(index.dependencies).toEqual({ minecraft: '1.21.1', 'fabric-loader': '0.16.9' })
    expect(index.files.map(f => f.path)).toEqual(['mods/known.jar'])
    const names = zip.getEntries().map(e => e.entryName)
    expect(names).toEqual(expect.arrayContaining(['overrides/mods/own.jar', 'overrides/config/a.toml']))
    expect(names).not.toContain('overrides/mods/known.jar')
    // круг: экспортированную сборку можно прочитать обратно
    expect(packs.readMrIndex(out).loader).toBe('fabric')
  })
})
