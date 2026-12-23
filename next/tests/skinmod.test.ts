import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findJar, LOCAL_SOURCE, prepareLocalSkin, remove, status, withLocalFirst } from '../src/main/engine/skinmod'

const tmp: string[] = []
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

describe('мод скинов по сети', () => {
  it('находит jar мода среди других файлов, включая отключённый', () => {
    expect(findJar(['sodium.jar', 'CustomSkinLoader_Universal-15.1.jar'])).toBe('CustomSkinLoader_Universal-15.1.jar')
    expect(findJar(['customskinloader-fabric.jar.disabled'])).toBe('customskinloader-fabric.jar.disabled')
    expect(findJar(['sodium.jar', 'skinlayers.jar'])).toBeNull()
  })
  it('status и remove: vanilla не поддерживается, мод удаляется только при наличии', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-skin-')); tmp.push(root)
    const dir = path.join(root, 'instances', 'i1', 'mods'); fs.mkdirSync(dir, { recursive: true })
    expect(status(root, { id: 'i1', loader: 'vanilla' }).supported).toBe(false)
    expect(status(root, { id: 'i1', loader: 'fabric' })).toEqual({ supported: true, installed: false, enabled: false, file: null })
    fs.writeFileSync(path.join(dir, 'CustomSkinLoader_Universal-15.1.jar'), 'x'); fs.writeFileSync(path.join(dir, 'other.jar'), 'y')
    expect(status(root, { id: 'i1', loader: 'forge' })).toMatchObject({ installed: true, enabled: true })
    expect(remove(root, { id: 'i1' })).toBe(true)
    expect(fs.readdirSync(dir)).toEqual(['other.jar'])
    expect(remove(root, { id: 'i1' })).toBe(false)
  })
})

describe('свой скин из лаунчера в CustomSkinLoader', () => {
  const PNG = 'data:image/png;base64,' + Buffer.from('png-bytes').toString('base64')
  const setup = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-skin-')); tmp.push(root)
    fs.mkdirSync(path.join(root, 'instances', 'i1', 'mods'), { recursive: true })
    fs.writeFileSync(path.join(root, 'instances', 'i1', 'mods', 'CustomSkinLoader_Universal-15.1.jar'), 'x')
    return { root, base: path.join(root, 'instances', 'i1', 'CustomSkinLoader') }
  }
  it('без мода ничего не делает', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-skin-')); tmp.push(root)
    expect(prepareLocalSkin(root, 'i1', 'Steve', { data: PNG, slim: false })).toBe(false)
    expect(fs.existsSync(path.join(root, 'instances', 'i1', 'CustomSkinLoader'))).toBe(false)
  })
  it('первый запуск: кладёт скин и источник в ExtraList', () => {
    const { root, base } = setup()
    expect(prepareLocalSkin(root, 'i1', 'drainedgod', { data: PNG, slim: true })).toBe(true)
    expect(fs.readFileSync(path.join(base, 'LocalSkin', 'skins', 'drainedgod.png'), 'utf8')).toBe('png-bytes')
    expect(JSON.parse(fs.readFileSync(path.join(base, 'ExtraList', LOCAL_SOURCE + '.json'), 'utf8'))).toMatchObject({ type: 'Legacy', model: 'slim', skin: 'LocalSkin/skins/{USERNAME}.png' })
  })
  it('есть конфиг мода: источник ставится первым, без дублей', () => {
    const { root, base } = setup()
    fs.mkdirSync(base, { recursive: true })
    fs.writeFileSync(path.join(base, 'CustomSkinLoader.json'), JSON.stringify({ version: '15.1', loadlist: [{ name: 'Mojang', type: 'MojangAPI' }, { name: LOCAL_SOURCE, type: 'Legacy' }] }))
    prepareLocalSkin(root, 'i1', 'drainedgod', { data: PNG, slim: false })
    const cfg = JSON.parse(fs.readFileSync(path.join(base, 'CustomSkinLoader.json'), 'utf8'))
    expect(cfg.version).toBe('15.1')
    expect(cfg.loadlist.map((x: { name: string }) => x.name)).toEqual([LOCAL_SOURCE, 'Mojang'])
    expect(withLocalFirst(cfg, false)).toBeNull()
  })
  it('скин сняли в лаунчере: удаляется только свой файл', () => {
    const { root, base } = setup()
    prepareLocalSkin(root, 'i1', 'drainedgod', { data: PNG, slim: false })
    fs.writeFileSync(path.join(base, 'LocalSkin', 'skins', 'Friend.png'), 'f')
    prepareLocalSkin(root, 'i1', 'drainedgod', null)
    expect(fs.readdirSync(path.join(base, 'LocalSkin', 'skins'))).toEqual(['Friend.png'])
  })
  it('недопустимый ник не пишет файлов', () => {
    const { root, base } = setup()
    expect(prepareLocalSkin(root, 'i1', '../evil', { data: PNG, slim: false })).toBe(false)
    expect(fs.existsSync(base)).toBe(false)
  })
})
