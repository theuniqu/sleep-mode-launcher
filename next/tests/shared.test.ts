import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cloneInstanceDir, scan, share } from '../src/main/engine/shared'
import { duplicate } from '../src/main/engine/instances'

const tmp: string[] = []
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-share-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })
const put = (root: string, rel: string, data: Buffer | string) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p }
const big = (c: string, n = 40_000) => Buffer.alloc(n, c)
const same = (a: string, b: string) => { const x = fs.statSync(a, { bigint: true }), y = fs.statSync(b, { bigint: true }); return x.ino === y.ino && x.dev === y.dev }

describe('общий склад файлов между сборками', () => {
  it('scan находит одинаковые файлы, share заменяет их ссылками; содержимое и разные файлы целы', async () => {
    const root = mk()
    const a = put(root, 'instances/a/mods/sodium.jar', big('s')), b = put(root, 'instances/b/mods/sodium.jar', big('s'))
    const c = put(root, 'instances/c/mods/sodium-copy.jar', big('s'))
    const other = put(root, 'instances/b/mods/lithium.jar', big('l')), small = put(root, 'instances/b/mods/tiny.jar', 'x')
    const pack = put(root, 'instances/a/resourcepacks/p.zip', big('z')), pack2 = put(root, 'instances/b/resourcepacks/p.zip', big('z'))
    const s1 = await scan(root)
    expect(s1).toMatchObject({ files: 6, duplicates: 3, saveable: 3 * 40_000, alreadyShared: 0 })
    const r = await share(root)
    expect(r).toEqual({ linked: 3, saved: 120_000, failed: 0 })
    expect(same(a, b) && same(a, c)).toBe(true); expect(same(pack, pack2)).toBe(true)
    expect(same(a, other)).toBe(false)
    expect(fs.readFileSync(b).equals(big('s'))).toBe(true); expect(fs.readFileSync(small, 'utf8')).toBe('x')
    const s2 = await scan(root)
    expect(s2.saveable).toBe(0); expect(s2.alreadyShared).toBe(120_000)
    expect((await share(root)).linked).toBe(0) // повторный запуск ничего не меняет
    expect(fs.readdirSync(path.join(root, 'instances/b/mods')).some(n => n.endsWith('.sml-link'))).toBe(false)
  })
  it('замена файла (как делает загрузчик: временный файл и переименование) не портит чужую копию', async () => {
    const root = mk()
    const a = put(root, 'instances/a/mods/m.jar', big('m')), b = put(root, 'instances/b/mods/m.jar', big('m'))
    await share(root)
    fs.writeFileSync(b + '.part', big('n')); fs.renameSync(b + '.part', b)
    expect(fs.readFileSync(a).equals(big('m'))).toBe(true); expect(fs.readFileSync(b).equals(big('n'))).toBe(true)
  })
  it('копия сборки: моды ссылками, настройки обычной копией, логи пропущены', () => {
    const root = mk()
    const mod = put(root, 'instances/a/mods/x.jar', big('x'))
    put(root, 'instances/a/options.txt', 'fov:70'); put(root, 'instances/a/logs/latest.log', 'log'); put(root, 'instances/a/config/c.json', '{}')
    const list = duplicate(root, [{ id: 'a', name: 'A', mc: '1.20.1', loader: 'fabric', created: 1, lastPlayed: null, playedMs: 0 }], 'a', 5, 'copy')
    expect(list).toHaveLength(2)
    const d = path.join(root, 'instances/copy')
    expect(same(mod, path.join(d, 'mods/x.jar'))).toBe(true)
    expect(fs.readFileSync(path.join(d, 'options.txt'), 'utf8')).toBe('fov:70'); expect(same(path.join(root, 'instances/a/options.txt'), path.join(d, 'options.txt'))).toBe(false)
    expect(fs.existsSync(path.join(d, 'logs'))).toBe(false); expect(fs.existsSync(path.join(d, 'config/c.json'))).toBe(true)
    cloneInstanceDir(path.join(root, 'instances/a'), path.join(root, 'instances/z')); expect(fs.existsSync(path.join(root, 'instances/z/mods/x.jar'))).toBe(true)
  })
})
