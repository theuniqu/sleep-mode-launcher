import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as shots from '../src/main/engine/shots'

const tmp: string[] = []
const mkRoot = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-shots-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) })

function put(root: string, id: string, file: string, ageSec: number, data = 'x') {
  const p = path.join(root, 'instances', id, 'screenshots', file)
  fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data)
  const t = new Date(Date.now() - ageSec * 1000); fs.utimesSync(p, t, t)
}

describe('скриншоты', () => {
  it('собирает снимки всех сборок, новые первыми, не-картинки пропускает', () => {
    const root = mkRoot()
    put(root, 'a', 'old.png', 500); put(root, 'b', 'new.jpg', 10); put(root, 'a', 'notes.txt', 1)
    const l = shots.list(root)
    expect(l.map(s => `${s.instanceId}/${s.file}`)).toEqual(['b/new.jpg', 'a/old.png'])
    expect(shots.list(root, 'a')).toHaveLength(1)
    expect(shots.list(mkRoot())).toEqual([])
  })
  it('пути: только картинки внутри screenshots, обход каталогов запрещён', () => {
    const root = mkRoot()
    expect(shots.resolve(root, 'a', 'x.png')).toBe(path.join(root, 'instances', 'a', 'screenshots', 'x.png'))
    for (const bad of ['../x.png', '..\\x.png', 'a/b.png', 'x.exe', 'C:x.png']) expect(() => shots.resolve(root, 'a', bad)).toThrow()
    expect(() => shots.resolve(root, '../a', 'x.png')).toThrow()
  })
  it('remove удаляет файл и не падает, если его уже нет', () => {
    const root = mkRoot(); put(root, 'a', 'x.png', 5)
    shots.remove(root, 'a', 'x.png'); expect(shots.list(root)).toEqual([])
    expect(() => shots.remove(root, 'a', 'x.png')).not.toThrow()
  })
  it('mime по расширению', () => { expect(shots.mime('a.PNG')).toBe('image/png'); expect(shots.mime('a.jpg')).toBe('image/jpeg') })
})
