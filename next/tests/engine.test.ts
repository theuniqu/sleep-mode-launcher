import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { compareVersions, pickAsset } from '../src/main/engine/updater'
import { mergeVersions, type ResolvedVersion } from '../src/main/engine/versions'
import { fileValid, hashFile } from '../src/main/engine/net'

const tmp: string[] = []
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

describe('compareVersions', () => {
  it('сравнивает по числам, а не по строкам', () => {
    expect(compareVersions('2.10.0', '2.9.9')).toBe(1)
    expect(compareVersions('v2.1.0', '2.1.0')).toBe(0)
    expect(compareVersions('2.0.9', '2.1.0')).toBe(-1)
    expect(compareVersions('3', '2.9.9')).toBe(1)
  })
})

describe('pickAsset', () => {
  const assets = [
    { name: 'Sleep.Mode.Launcher-Setup-3.0.0.exe', browser_download_url: 'https://x/setup.exe', size: 100, digest: 'sha256:aa' },
    { name: 'app-3.0.0-electron33.4.11.asar', browser_download_url: 'https://x/app.asar', size: 10, digest: 'sha256:bb' }
  ]
  it('берёт быстрый файл, если версия Electron совпадает', () => {
    const a = pickAsset(assets, '33.4.11')
    expect(a?.kind).toBe('asar'); expect(a?.sha256).toBe('bb')
  })
  it('берёт полный установщик, если Electron другой', () => {
    expect(pickAsset(assets, '34.0.0')?.kind).toBe('exe')
  })
  it('возвращает null, если подходящих файлов нет', () => {
    expect(pickAsset([], '33.4.11')).toBeNull()
  })
})

describe('mergeVersions', () => {
  const parent: ResolvedVersion = { id: '1.21', _base: '1.21', libraries: [{ n: 'p' }], arguments: { game: ['a'], jvm: ['x'] }, assets: '17', mainClass: 'net.minecraft.client.main.Main' }
  it('склеивает библиотеки и аргументы, профиль загрузчика идёт первым', () => {
    const m = mergeVersions(parent, { id: 'fabric-1.21', inheritsFrom: '1.21', libraries: [{ n: 'f' }], arguments: { game: ['b'] }, mainClass: 'net.fabricmc.Knot' })
    expect(m.libraries).toEqual([{ n: 'f' }, { n: 'p' }])
    expect(m.arguments).toEqual({ game: ['a', 'b'], jvm: ['x'] })
    expect(m.mainClass).toBe('net.fabricmc.Knot'); expect(m.assets).toBe('17'); expect(m._base).toBe('1.21')
  })
})

describe('файлы и хэши', () => {
  it('hashFile и fileValid проверяют содержимое и размер', async () => {
    const dir = mkTmp(); const f = path.join(dir, 'a.bin'); const data = Buffer.from('sleep mode')
    fs.writeFileSync(f, data)
    const sha1 = crypto.createHash('sha1').update(data).digest('hex')
    expect(await hashFile(f, 'sha1')).toBe(sha1)
    expect(await fileValid(f, { sha1, size: data.length }, true)).toBe(true)
    expect(await fileValid(f, { sha1: '0'.repeat(40) }, true)).toBe(false)
    expect(await fileValid(f, { size: 1 })).toBe(false)
    expect(await fileValid(path.join(dir, 'missing'), {})).toBe(false)
  })
})
