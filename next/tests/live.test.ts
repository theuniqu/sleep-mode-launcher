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

describe.skipIf(!live)('живые сборки', () => {
  it('ставит сборку Modrinth целиком и экспортирует обратно: все моды находятся ссылками', async () => {
    const mr = await import('../src/main/engine/modrinth')
    const packs = await import('../src/main/engine/packs')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-live-'))
    try {
      const found = await mr.search({ query: 'fabulously optimized', type: 'modpack', limit: 5 })
      const hit = found.hits.find(h => h.slug === 'fabulously-optimized')
      expect(hit, 'сборка найдена').toBeTruthy()
      const file = await packs.fetchMrPack(root, hit!.id)
      const pack = packs.readMrIndex(file)
      const instDir = path.join(root, 'instances', 'p1')
      const res = await packs.applyMrPack(pack, instDir)
      expect(res.files).toBeGreaterThan(5)
      const modsCount = fs.readdirSync(path.join(instDir, 'mods')).length
      expect(modsCount).toBeGreaterThan(5)
      const out = path.join(root, 'back.mrpack')
      const ex = await packs.exportMrPack(root, { id: 'p1', name: 'Back', mc: pack.mc, loader: pack.loader, loaderVersion: pack.loaderVersion ?? undefined }, { includeResources: true }, out)
      console.log('LIVE-PACK>>' + JSON.stringify({ mc: pack.mc, loader: pack.loader, files: res.files, overrides: res.overrides, mods: modsCount, linked: ex.linked, inArchive: ex.inArchive }) + '<<')
      expect(ex.linked).toBeGreaterThan(modsCount - 3)
    } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) }
  }, 300_000)
})

describe.skipIf(!live)('живой Mojang', () => {
  it('скин по нику: настоящий PNG 64×64', async () => {
    const { fetchSkinByNick, parseSkinPng } = await import('../src/main/engine/skins')
    const r = await fetchSkinByNick('Notch')
    const size = parseSkinPng(r.data)
    console.log('LIVE-SKIN>>' + JSON.stringify({ name: r.name, slim: r.slim, size }) + '<<')
    expect(size.width).toBe(64)
  }, 30_000)
})

describe.skipIf(!live)('живое обновление', () => {
  it('GitHub: находит быстрый файл для нашей версии Electron, скачивает и проверяет sha256', async () => {
    const { check } = await import('../src/main/engine/updater')
    const { downloadFile, hashFile } = await import('../src/main/engine/net')
    const c = await check('theuniqu/sleep-mode-launcher', '2.0.0', '33.4.11')
    expect(c.available).toBe(true)
    expect(['asar', 'exe']).toContain(c.asset?.kind) // в некоторых релизах только полный установщик (надёжнее для старых клиентов)
    const full = await check('theuniqu/sleep-mode-launcher', '2.0.0', '99.0.0') // другой Electron — полный установщик
    expect(full.asset?.kind).toBe('exe')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-live-'))
    try {
      const file = path.join(dir, 'app.patch')
      await downloadFile(c.asset!.url, file, { sha256: c.asset!.sha256!, verifyDisk: true })
      expect(await hashFile(file, 'sha256')).toBe(c.asset!.sha256)
      console.log('LIVE-UPD>>' + JSON.stringify({ version: c.version, asset: c.asset!.name, size: fs.statSync(file).size, fullAsset: full.asset?.name }) + '<<')
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }, 60_000)
})
