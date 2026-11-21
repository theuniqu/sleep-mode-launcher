import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { analyze, collect } from '../src/main/engine/crash'
import * as clean from '../src/main/engine/clean'
import * as diag from '../src/main/engine/diag'
import { buildSwapScript } from '../src/main/engine/swap'

const tmp: string[] = []
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) })

describe('анализ падений', () => {
  it('память, версия Java, повреждённые файлы, графика', () => {
    expect(analyze('java.lang.OutOfMemoryError: Java heap space').hints[0]).toContain('не хватило памяти')
    expect(analyze('UnsupportedClassVersionError: x has been compiled by a more recent version, class file version 65.0').hints[0]).toContain('Java 21')
    expect(analyze('Error: Could not find or load main class net.minecraft.client.main.Main').hints[0]).toContain('Повреждены файлы')
    expect(analyze('GLFW error 65542: WGL: The driver does not appear to support OpenGL').hints[0]).toContain('видеодрайвера')
  })
  it('Fabric: находит мод-виновник и привязывает к файлу в папке mods', () => {
    const r = analyze("Incompatible mods found!\n - Mod 'Sodium Extra' (sodium-extra) 0.5 requires version 0.6 of sodium, which is missing", { modFiles: ['sodium-extra-fabric-0.5.jar', 'lithium.jar'] })
    expect(r.hints.join(' ')).toContain('несовместимые моды')
    expect(r.suspects).toEqual([{ name: 'Sodium Extra', id: 'sodium-extra', file: 'sodium-extra-fabric-0.5.jar' }])
  })
  it('Forge: список Suspected Mods; служебные идентификаторы игнорируются', () => {
    const r = analyze('Suspected Mods: \n\tCreate (create)\n\tMinecraft (minecraft)\n\n', { modFiles: ['create-1.20.1.jar'] })
    expect(r.suspects.map(s => s.id)).toEqual(['create'])
  })
  it('без известной причины подсказывает код выхода, summary берёт исключение', () => {
    expect(analyze('ничего', { code: 1 }).hints[0]).toContain('кодом 1')
    expect(analyze('Description: Rendering screen\njava.lang.NullPointerException: boom').summary).toBe('Rendering screen · NullPointerException: boom')
  })
  it('collect берёт свежий crash-report и хвост лога', () => {
    const dir = mkTmp(); fs.mkdirSync(path.join(dir, 'crash-reports')); fs.mkdirSync(path.join(dir, 'logs'))
    fs.writeFileSync(path.join(dir, 'crash-reports', 'crash-1.txt'), 'REPORT-TEXT'); fs.writeFileSync(path.join(dir, 'logs', 'latest.log'), 'a\nb\nLOG-TAIL')
    const t = collect(dir, Date.now() - 5000)
    expect(t).toContain('REPORT-TEXT'); expect(t).toContain('LOG-TAIL')
    expect(collect(dir, Date.now() + 60_000)).not.toContain('REPORT-TEXT') // старый отчёт не берём
  })
})

/** Корень данных с версией 1.21 (нужна сборкам) и 1.20 (никому не нужна), чтобы не ходить в сеть, манифест кладётся в кэш. */
function makeRoot() {
  const root = mkTmp()
  const write = (rel: string, data: string | Buffer) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data) }
  const sha1 = (s: string) => crypto.createHash('sha1').update(s).digest('hex')
  const v121 = JSON.stringify({ id: '1.21', assetIndex: { id: '17' }, javaVersion: { majorVersion: 21 }, libraries: [{ name: 'a:used:1', downloads: { artifact: { path: 'a/used/1/used-1.jar', url: 'u', sha1: 'x', size: 4 } } }] })
  const v120 = JSON.stringify({ id: '1.20', assetIndex: { id: '12' }, libraries: [] })
  write('versions/1.21/1.21.json', v121); write('versions/1.20/1.20.json', v120)
  write('cache/version_manifest_v2.json', JSON.stringify({ latest: { release: '1.21', snapshot: '1.21' }, versions: [{ id: '1.21', type: 'release', releaseTime: '2024-01-01T00:00:00Z', url: 'u', sha1: sha1(v121) }, { id: '1.20', type: 'release', releaseTime: '2023-01-01T00:00:00Z', url: 'u', sha1: sha1(v120) }] }))
  write('libraries/a/used/1/used-1.jar', 'used'); write('libraries/b/unused/9/unused-9.jar', 'unusedxx')
  write('assets/indexes/17.json', JSON.stringify({ objects: { 'x.ogg': { hash: 'aa11', size: 1 } } })); write('assets/indexes/12.json', JSON.stringify({ objects: { 'y.ogg': { hash: 'bb22', size: 1 } } }))
  write('assets/objects/aa/aa11', '1'); write('assets/objects/bb/bb22', '2')
  write('cache/installers/forge.jar', 'installer-bytes'); write('runtimes/_download/leftover/x', 'zz')
  return root
}

describe('очистка', () => {
  it('scan находит только лишнее и не трогает нужное для оставшихся сборок', async () => {
    const root = makeRoot()
    const s = await clean.scan(root, [{ version: '1.21', loader: 'vanilla' }])
    const paths = s.items.map(i => i.path)
    expect(paths).toContain('versions/1.20'); expect(paths).not.toContain('versions/1.21')
    expect(paths).toContain('libraries/b/unused/9/unused-9.jar'); expect(paths).not.toContain('libraries/a/used/1/used-1.jar')
    expect(paths).toContain('assets/indexes/12.json'); expect(paths).toContain('assets/objects/bb/bb22'); expect(paths).not.toContain('assets/objects/aa/aa11')
    expect(paths).toContain('cache/installers'); expect(paths).toContain('runtimes/_download')
    expect(s.total).toBeGreaterThan(0)
  })
  it('run удаляет выбранные категории и освобождает место; остальное остаётся', async () => {
    const root = makeRoot()
    const r = await clean.run(root, [{ version: '1.21', loader: 'vanilla' }], ['libraries', 'versions'])
    expect(r.removed).toBe(2); expect(r.freed).toBeGreaterThan(0)
    expect(fs.existsSync(path.join(root, 'versions', '1.20'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'versions', '1.21'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'libraries', 'a', 'used', '1', 'used-1.jar'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'libraries', 'b'))).toBe(false) // пустые каталоги убираются
    expect(fs.existsSync(path.join(root, 'assets', 'objects', 'bb', 'bb22'))).toBe(true) // категорию assets не выбирали
  })
  it('без целей ничего не считается лишним в ресурсах и Java (защита от пустой конфигурации)', async () => {
    const root = makeRoot()
    const s = await clean.scan(root, [])
    expect(s.items.some(i => i.cat === 'assets' && i.path.startsWith('assets/objects'))).toBe(false)
  })
})

describe('диагностика (без сети)', () => {
  it('папка данных, место, память и целостность: повреждённая библиотека даёт ошибку с кнопкой восстановления', async () => {
    const root = makeRoot()
    fs.mkdirSync(path.join(root, 'cache', 'installed'), { recursive: true })
    fs.writeFileSync(path.join(root, 'cache', 'installed', 'vanilla-1.21.json'), JSON.stringify({ id: '1.21' }))
    const inst = { id: 'i1', name: 'Мир', mc: '1.21', loader: 'vanilla' as const }
    let items = await diag.run(root, [inst], { network: false })
    expect(items.find(i => i.id === 'dir')?.status).toBe('ok')
    expect(items.find(i => i.id === 'disk')).toBeTruthy(); expect(items.find(i => i.id === 'ram')).toBeTruthy()
    const files = items.find(i => i.id === 'files:i1')!
    expect(files.status).toBe('err') // нет client.jar → повреждено
    expect(files.fix).toMatchObject({ type: 'repair', versionId: '1.21', instanceId: 'i1' })
    fs.mkdirSync(path.join(root, 'versions', '1.21'), { recursive: true }); fs.writeFileSync(path.join(root, 'versions', '1.21', '1.21.jar'), 'jar')
    items = await diag.run(root, [inst], { network: false })
    expect(items.find(i => i.id === 'files:i1')?.status).toBe('ok')
    expect(items.some(i => i.id.startsWith('net:'))).toBe(false)
  })
})

describe('обновление', () => {
  it('скрипт подмены ждёт выхода, подменяет asar, при ошибке откатывает и всё равно открывает лаунчер', () => {
    const s = buildSwapScript('C:\\App\\resources\\app.asar', 'C:\\U\\app.patch', 'C:\\App\\Sleep Mode Launcher.exe')
    expect(s).toContain('move /y "C:\\App\\resources\\app.asar" "C:\\App\\resources\\app.asar.old"')
    expect(s).toContain('copy /y "C:\\U\\app.patch" "C:\\App\\resources\\app.asar"')
    expect(s).toContain('move /y "C:\\App\\resources\\app.asar.old" "C:\\App\\resources\\app.asar"') // откат
    expect(s).toContain('start "" "C:\\App\\Sleep Mode Launcher.exe"')
    expect(s.split('\r\n').length).toBeGreaterThan(10)
  })
  it('с PID: ждёт завершения процесса до подмены, затем добивает по таймауту', () => {
    const s = buildSwapScript('C:\\App\\resources\\app.asar', 'C:\\U\\app.patch', 'C:\\App\\Sleep Mode Launcher.exe', 4242)
    expect(s).toContain('tasklist /FI "PID eq 4242"')
    expect(s).toContain('taskkill /F /PID 4242')
    expect(s.indexOf('tasklist')).toBeLessThan(s.indexOf('move /y'))
    expect(s).toContain('findstr /c:"4242"')
    expect(s).not.toMatch(/\|\s*find/) // конвейер на конце виснул в консоли, запущенной из приложения
    expect(buildSwapScript('a', 'b', 'c')).not.toContain('tasklist') // без PID поведение прежнее
  })
})
