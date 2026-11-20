import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mavenPath, planLibraries, ruleOk, OS_NAME } from '../src/main/engine/install'
import { build, offlineUuid } from '../src/main/engine/launch'
import { compatible, parseMajor, pickJava, recommend, requiredMajor, type JavaInfo } from '../src/main/engine/java'
import { resolveRam } from '../src/main/engine/game'
import { neoMc } from '../src/main/engine/loaders'
import type { ResolvedVersion } from '../src/main/engine/versions'

const tmp: string[] = []
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

describe('offlineUuid', () => {
  it('совпадает с тем, что считает сам Minecraft', () => {
    expect(offlineUuid('Notch')).toBe('b50ad385-829d-3141-a216-7e7d7539ba7f')
  })
})

describe('правила и библиотеки', () => {
  it('ruleOk учитывает ОС и features', () => {
    expect(ruleOk(undefined)).toBe(true)
    expect(ruleOk([{ action: 'allow' }, { action: 'disallow', os: { name: OS_NAME } }])).toBe(false)
    expect(ruleOk([{ action: 'allow', os: { name: 'plan9' } }])).toBe(false)
    expect(ruleOk([{ action: 'allow', features: { has_custom_resolution: true } }], { has_custom_resolution: true })).toBe(true)
  })
  it('mavenPath собирает путь с классификатором и расширением', () => {
    expect(mavenPath('net.fabricmc:fabric-loader:0.16.9')).toBe('net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar')
    expect(mavenPath('org.lwjgl:lwjgl:3.3.3:natives-windows')).toBe('org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar')
    expect(mavenPath('a.b:c:1.0@zip')).toBe('a/b/c/1.0/c-1.0.zip')
  })
  it('у повторяющихся библиотек в classpath побеждает первая (профиль загрузчика)', () => {
    const vj = { id: 'x', _base: 'x', libraries: [
      { name: 'org.ow2.asm:asm:9.7', downloads: { artifact: { path: 'asm/9.7.jar', url: 'u1', sha1: 'a', size: 1 } } },
      { name: 'org.ow2.asm:asm:9.2', downloads: { artifact: { path: 'asm/9.2.jar', url: 'u2', sha1: 'b', size: 1 } } }
    ] } as ResolvedVersion
    const plan = planLibraries('/root', vj)
    expect(plan.cp).toHaveLength(1); expect(plan.cp[0]).toContain('9.7')
    expect(plan.items).toHaveLength(2)
  })
})

describe('build', () => {
  it('собирает команду: память, classpath, главный класс и подстановки', () => {
    const root = mkTmp()
    const vj = { id: 'fabric-1.21', _base: '1.21', mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient', assetIndex: { id: '17' }, libraries: [],
      arguments: { jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'], game: ['--username', '${auth_player_name}', '--uuid', '${auth_uuid}', '--version', '${version_name}'] } } as unknown as ResolvedVersion
    const cmd = build(root, vj, { username: 'Notch', javaPath: 'java', gameDir: path.join(root, 'game'), ramMb: 3072, jvmArgs: ['-XX:+UseG1GC'], auth: null })
    expect(cmd.args.slice(0, 3)).toEqual(['-Xmx3072M', '-Xms512M', '-XX:+UseG1GC'])
    expect(cmd.args).toContain('net.fabricmc.loader.impl.launch.knot.KnotClient')
    const game = cmd.args.slice(cmd.args.indexOf('net.fabricmc.loader.impl.launch.knot.KnotClient') + 1)
    expect(game).toEqual(['--username', 'Notch', '--uuid', 'b50ad385-829d-3141-a216-7e7d7539ba7f', '--version', '1.21'])
    expect(cmd.args.find(a => a.startsWith('-Djava.library.path='))).toContain('natives-fabric-1.21')
  })
  it('для старого формата minecraftArguments добавляет classpath и java.library.path сам', () => {
    const root = mkTmp()
    const vj = { id: '1.8.9', _base: '1.8.9', mainClass: 'net.minecraft.client.main.Main', assetIndex: { id: '1.8' }, libraries: [], minecraftArguments: '--username ${auth_player_name} --gameDir ${game_directory}' } as unknown as ResolvedVersion
    const cmd = build(root, vj, { username: 'Steve', javaPath: 'java', gameDir: '/g', ramMb: 2048, jvmArgs: [], auth: null })
    expect(cmd.args.some(a => a.startsWith('-Djava.library.path='))).toBe(true)
    expect(cmd.args).toContain('-cp')
    expect(cmd.args.slice(-4)).toEqual(['--username', 'Steve', '--gameDir', '/g'])
  })
})

describe('Java', () => {
  const j = (major: number, managed: boolean, is64 = true): JavaInfo => ({ ok: true, id: `j${major}${managed}`, path: `j${major}`, managed, major, version: String(major), is64, vendor: '' })
  it('parseMajor понимает старую и новую схему', () => { expect(parseMajor('1.8.0_402')).toBe(8); expect(parseMajor('21.0.4')).toBe(21); expect(parseMajor('17')).toBe(17) })
  it('requiredMajor: нет поля — Java 8, 16 заменяется на 17', () => {
    expect(requiredMajor({})).toBe(8); expect(requiredMajor({ javaVersion: { majorVersion: 16 } })).toBe(17); expect(requiredMajor({ javaVersion: { majorVersion: 21 } })).toBe(21)
  })
  it('compatible: для Java 8 строго 8, для 17+ не ниже', () => { expect(compatible(17, 8)).toBe(false); expect(compatible(21, 17)).toBe(true); expect(compatible(11, 17)).toBe(false) })
  it('pickJava предпочитает точное совпадение и среду лаунчера, 32-битную не берёт', () => {
    expect(pickJava([j(21, false), j(17, true), j(17, false)], 17)?.id).toBe('j17true')
    expect(pickJava([j(21, true)], 17, true)).toBeNull()
    expect(pickJava([j(17, true, false)], 17)).toBeNull()
  })
  it('recommend: потолок по памяти и разные JVM-флаги', () => {
    const r8 = recommend({}, 'vanilla'); const r21 = recommend({ javaVersion: { majorVersion: 21 } }, 'fabric', { mods: 100 })
    expect(r8.java).toBe(8); expect(r21.java).toBe(21); expect(r21.jvm).toContain('-XX:+ParallelRefProcEnabled'); expect(r8.jvm).not.toContain('-XX:+ParallelRefProcEnabled')
    expect(r21.recMb).toBeGreaterThanOrEqual(r21.minMb)
  })
})

describe('resolveRam', () => {
  const rec = { recMb: 4096, minMb: 2048, totalMb: 16384 }
  it('берёт рекомендацию, если явного значения нет', () => expect(resolveRam(undefined, rec).mb).toBe(4096))
  it('явное значение главнее рекомендации', () => expect(resolveRam(6144, rec).mb).toBe(6144))
  it('ограничивает по ОЗУ и объясняет почему', () => { const r = resolveRam(32768, rec); expect(r.mb).toBeLessThan(16384); expect(r.note).toContain('уменьшена') })
  it('у 32-битной Java предел 1,5 ГБ', () => expect(resolveRam(4096, rec, { is64: false }).mb).toBe(1536))
  it('предупреждает, если меньше минимума версии', () => expect(resolveRam(1024, rec).note).toContain('меньше минимума'))
})

describe('NeoForge', () => {
  it('neoMc переводит версию загрузчика в версию Minecraft', () => {
    expect(neoMc('21.1.77')).toBe('1.21.1'); expect(neoMc('20.4.237')).toBe('1.20.4'); expect(neoMc('26.3.0.113')).toBe('26.3'); expect(neoMc('19.0.1')).toBeNull()
  })
})
