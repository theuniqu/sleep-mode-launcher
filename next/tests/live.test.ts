// Живая проверка (нужна сеть, ~250 МБ): SML_LIVE=1 npm test -- live
// Ставит Minecraft 1.8.9 и Java 8 во временный каталог и доходит до запуска процесса игры без окна.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { prepare, play } from '../src/main/engine/game'
import { build } from '../src/main/engine/launch'

const live = process.env['SML_LIVE'] === '1'

describe.skipIf(!live)('живая установка и запуск', () => {
  it('prepare ставит Java, клиент, библиотеки и ассеты; команда запуска указывает на существующие файлы', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-live-'))
    try {
      let last = 0
      const prep = await prepare(root, { versionId: '1.8.9' }, { emit: p => { last = p.percent } })
      expect(prep.java.major).toBe(8)
      expect(last).toBe(100)
      const cmd = build(root, prep.vj, { username: 'LiveTest', javaPath: prep.java.path, gameDir: path.join(root, 'game'), ramMb: 1024, jvmArgs: ['-Djava.awt.headless=true'], auth: null })
      const cp = cmd.args[cmd.args.indexOf('-cp') + 1]!.split(path.delimiter)
      expect(cp.length).toBeGreaterThan(10)
      for (const f of cp) expect(fs.existsSync(f), f).toBe(true)
      expect(cmd.args).toContain('net.minecraft.client.main.Main')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  }, 15 * 60_000)

  it('play запускает процесс игры (без окна: headless), он читает аргументы и доходит до инициализации', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-live-'))
    try {
      const lines: string[] = []
      let exitCode: number | null | undefined
      const r = await play(root, { versionId: '1.8.9', username: 'LiveTest', ramMb: 1024, extraJvm: ['-Djava.awt.headless=true'], instanceId: 'live' }, { log: l => lines.push(l), exit: c => { exitCode = c } })
      await new Promise<void>(res => { const t = setInterval(() => { if (exitCode !== undefined) { clearInterval(t); res() } }, 200); setTimeout(() => { r.proc.kill(); clearInterval(t); res() }, 60_000) })
      const log = lines.join('\n')
      console.log('LOG-HEAD>>' + lines.slice(0, 14).join(' | ').slice(0, 1500) + '<<')
      expect(log).toMatch(/Setting user: LiveTest|HeadlessException|LWJGL/i)
    } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }) }
  }, 15 * 60_000)
})

describe.skipIf(!live)('живой Modrinth', () => {
  it('поиск, план с зависимостями, установка Sodium, опознание по хэшу и проверка обновлений', async () => {
    const mr = await import('../src/main/engine/modrinth')
    const mods = await import('../src/main/engine/mods')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-live-'))
    try {
      const found = await mr.search({ query: 'sodium', loader: 'fabric', mc: '1.21.1', limit: 5 })
      const sodium = found.hits.find(h => h.slug === 'sodium')
      expect(sodium, 'Sodium найден поиском').toBeTruthy()
      const plan = await mr.plan(sodium!.id, { loader: 'fabric', mc: '1.21.1' })
      expect(plan[0]!.file).toMatch(/\.jar$/)
      const files = await mods.installPlan(root, 'live', plan)
      expect(files).toContain(plan[0]!.file)
      const rows = await mods.list(root, 'live')
      const row = rows.find(r => r.file === plan[0]!.file)!
      expect(row.sha1).toBe(plan[0]!.sha1)
      expect(row.info?.title?.toLowerCase()).toContain('sodium')
      const upd = await mods.checkUpdates(root, 'live', { loader: 'fabric', mc: '1.21.1' })
      console.log('LIVE-MODS>>' + JSON.stringify({ file: row.file, title: row.info?.title, deps: plan.length - 1, updates: Object.keys(upd).length }) + '<<')
    } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) }
  }, 120_000)
})
