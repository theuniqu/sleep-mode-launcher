import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { scan, scanJar } from '../src/main/engine/modscan'

const tmp: string[] = []
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-scan-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

/** Делает .jar, внутри которого один «класс» с заданным текстом (как константы настоящего класса). */
function jar(dir: string, name: string, classText: string | null): string {
  const z = new AdmZip()
  z.addFile('fabric.mod.json', Buffer.from('{"id":"x"}'))
  if (classText !== null) z.addFile('a/B.class', Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0]), Buffer.from(classText, 'latin1')]))
  const f = path.join(dir, name)
  z.writeZip(f)
  return f
}

describe('проверка модов на вирусы', () => {
  it('чистый мод и мод без классов — ок', () => {
    const d = mk()
    expect(scanJar(jar(d, 'a.jar', 'net/minecraft/class_310 render world sodium'))).toEqual({ level: 'ok', reasons: [] })
    expect(scanJar(jar(d, 'b.jar', null)).level).toBe('ok')
  })
  it('Discord-вебхук и поиск токенов — опасно', () => {
    const d = mk()
    const r = scanJar(jar(d, 'c.jar', 'https://discord.com/api/webhooks/123/abc \u0000 Local Storage/leveldb \u0000 Discord'))
    expect(r.level).toBe('danger')
    expect(r.reasons.join(' ')).toContain('Discord-вебхук')
    expect(r.reasons.join(' ')).toContain('токены Discord')
  })
  it('майнер и браузерные пароли — опасно', () => {
    const d = mk()
    expect(scanJar(jar(d, 'm.jar', 'stratum+tcp://pool.example:3333 xmrig')).level).toBe('danger')
    expect(scanJar(jar(d, 'p.jar', 'User Data/Default/Login Data Google/Chrome')).level).toBe('danger')
  })
  it('запуск PowerShell и загрузка кода — предупреждение', () => {
    const d = mk()
    expect(scanJar(jar(d, 'w.jar', 'java/lang/ProcessBuilder powershell -enc')).level).toBe('warn')
    expect(scanJar(jar(d, 'u.jar', 'java/net/URLClassLoader https://evil.example/a.jar')).level).toBe('warn')
  })
  it('Runtime.exec без внешних программ и ссылки без загрузчика — не тревога (меньше ложных срабатываний)', () => {
    const d = mk()
    expect(scanJar(jar(d, 'n.jar', 'java/lang/Runtime availableProcessors https://modrinth.com')).level).toBe('ok')
  })
  it('scan: проходит все файлы, отключённые тоже, битый архив — предупреждение, прогресс по файлам', async () => {
    const root = mk()
    const dir = path.join(root, 'instances', 'i1', 'mods'); fs.mkdirSync(dir, { recursive: true })
    jar(dir, 'good.jar', 'hello'); jar(dir, 'bad.jar.disabled', 'discord.com/api/webhooks/1'); fs.writeFileSync(path.join(dir, 'broken.jar'), 'not a zip')
    fs.writeFileSync(path.join(dir, 'readme.txt'), 'x')
    const steps: number[] = []
    const rows = await scan(root, 'i1', d => steps.push(d))
    const by = Object.fromEntries(rows.map(r => [r.file, r.level]))
    expect(by).toEqual({ 'good.jar': 'ok', 'bad.jar.disabled': 'danger', 'broken.jar': 'warn' })
    expect(steps).toEqual([1, 2, 3])
    expect(await scan(root, 'нет')).toEqual([])
  })
})
