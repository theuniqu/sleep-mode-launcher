import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { borya, modSwitch } from '../src/main/engine/bundledmod'

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'borya-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })
const dir = () => path.join(root, 'instances', 'a', 'mods')

describe('мод Боря', () => {
  it('подходит только Fabric/Quilt на 1.21.1', () => {
    expect(borya.status(root, { id: 'a', loader: 'fabric', mc: '1.21.1' }).supported).toBe(true)
    expect(borya.status(root, { id: 'a', loader: 'quilt', mc: '1.21.1' }).supported).toBe(true)
    expect(borya.status(root, { id: 'a', loader: 'forge', mc: '1.21.1' }).supported).toBe(false)
    expect(borya.status(root, { id: 'a', loader: 'fabric', mc: '1.20.1' }).reason).toMatch(/1\.21\.1/)
  })
  it('ставит jar рядом с Fabric API без скачивания и снимает', async () => {
    fs.mkdirSync(dir(), { recursive: true })
    fs.writeFileSync(path.join(dir(), 'fabric-api-0.1.jar'), 'x')
    const src = path.join(root, 'b.jar'); fs.writeFileSync(src, 'jar')
    const inst = { id: 'a', loader: 'fabric' as const, mc: '1.21.1' }
    expect(await borya.install(root, inst, src)).toEqual(['mcfriend.jar'])
    expect(borya.status(root, inst)).toMatchObject({ installed: true, enabled: true })
    expect(await borya.install(root, inst, src)).toEqual([])
    expect(borya.remove(root, inst)).toBe(true)
    expect(borya.status(root, inst).installed).toBe(false)
  })
  it('на неподходящей сборке отказывает', async () => {
    await expect(borya.install(root, { id: 'a', loader: 'forge', mc: '1.21.1' }, 'x')).rejects.toThrow()
  })
  it('выключатели модов ставятся отдельно и Борю не трогают', async () => {
    fs.mkdirSync(dir(), { recursive: true })
    for (const f of ['fabric-api-0.1.jar', 'mcfriend.jar']) fs.writeFileSync(path.join(dir(), f), 'x')
    const src = path.join(root, 's.jar'); fs.writeFileSync(src, 'jar'); const inst = { id: 'a', loader: 'fabric' as const, mc: '1.21.1' }
    expect(await modSwitch.install(root, inst, src)).toEqual(['sleepswitch.jar'])
    expect(modSwitch.remove(root, inst)).toBe(true)
    expect(fs.readdirSync(dir()).sort()).toEqual(['fabric-api-0.1.jar', 'mcfriend.jar'])
  })
})
