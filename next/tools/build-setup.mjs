// Сборка установщика переписанной версии: node tools/build-setup.mjs (или npm run dist).
// Шаги: electron-vite build → electron-builder (папка win-unpacked) → payload.zip → установщик (то же окно, что у нынешней версии).
// Установщик собирается во временной папке dist/setup-build, исходная папка installer/ не затрагивается.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const NEXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = path.resolve(NEXT, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(NEXT, 'package.json'), 'utf8'))
const node = process.execPath
const run = (cmd, args, cwd = NEXT) => execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } })
const builder = path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js')
const viteCli = path.join(NEXT, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')

console.log('1/4 сборка кода')
run(node, [viteCli, 'build'])

console.log('2/4 упаковка приложения')
fs.rmSync(path.join(NEXT, 'dist', 'win-unpacked'), { recursive: true, force: true })
run(node, [builder, '--projectDir', NEXT, '--win', 'dir', '--x64'])
const unpacked = path.join(NEXT, 'dist', 'win-unpacked')
if (!fs.existsSync(path.join(unpacked, 'Sleep Mode Launcher.exe'))) throw new Error('Нет Sleep Mode Launcher.exe в dist/win-unpacked')

console.log('3/4 пакет установки')
const work = path.join(NEXT, 'dist', 'setup-build')
fs.rmSync(work, { recursive: true, force: true })
fs.mkdirSync(work, { recursive: true })
const src = path.join(ROOT, 'installer')
for (const f of ['main.js', 'preload.js', 'package.json']) fs.copyFileSync(path.join(src, f), path.join(work, f))
fs.cpSync(path.join(src, 'ui'), path.join(work, 'ui'), { recursive: true })
// шрифты, фон и значки окна установщика берутся из assets/ (в git их копии не хранятся)
const ui = path.join(work, 'ui'); const assets = path.join(ROOT, 'assets')
fs.mkdirSync(path.join(ui, 'fonts'), { recursive: true })
for (const f of fs.readdirSync(path.join(assets, 'fonts')).filter(x => x.endsWith('.woff2'))) fs.copyFileSync(path.join(assets, 'fonts', f), path.join(ui, 'fonts', f))
for (const [from, to] of [['wallpapers/night.jpg', 'bg.jpg'], ['brand/icon-256.png', 'logo.png'], ['brand/icon.ico', 'icon.ico']]) fs.copyFileSync(path.join(assets, from), path.join(ui, to))
// electronDist в package.json установщика задан относительно installer/ — пересчитываем для временной папки
const ipkg = JSON.parse(fs.readFileSync(path.join(work, 'package.json'), 'utf8'))
ipkg.build.electronDist = path.relative(work, path.join(ROOT, 'node_modules', 'electron', 'dist')).replace(/\\/g, '/')
fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify(ipkg, null, 2))
const zip = path.join(work, 'payload.zip')
run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', unpacked, '.'])
fs.writeFileSync(path.join(work, 'payload.json'), JSON.stringify({ version: pkg.version }))
console.log('payload', (fs.statSync(zip).size / 1048576).toFixed(1), 'MB')

console.log('4/4 установщик')
run(node, [builder, '--projectDir', work, '--win', 'portable'])
const dest = path.join(NEXT, 'dist', `Sleep.Mode.Launcher-Setup-${pkg.version}.exe`)
fs.copyFileSync(path.join(work, 'dist', 'Sleep-Mode-Setup.exe'), dest)
// Быстрое обновление: только код приложения; имя содержит версию Electron, чтобы обновлялись лишь совместимые установки
const asar = path.join(NEXT, 'dist', `app-${pkg.version}-electron${pkg.build.electronVersion}.asar`)
fs.copyFileSync(path.join(unpacked, 'resources', 'app.asar'), asar)
console.log('быстрое обновление', asar, (fs.statSync(asar).size / 1048576).toFixed(1), 'МБ')
console.log('готово', dest, (fs.statSync(dest).size / 1048576).toFixed(1), 'МБ')
