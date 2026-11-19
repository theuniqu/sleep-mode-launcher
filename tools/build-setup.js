// Сборка установщика: node tools/build-setup.js (сначала npm run dist — нужна dist/win-unpacked)
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), INS = path.join(ROOT, 'installer'), UI = path.join(INS, 'ui');
const pkg = require(path.join(ROOT, 'package.json'));
const unpacked = path.join(ROOT, 'dist', 'win-unpacked');
if (!fs.existsSync(path.join(unpacked, 'Sleep Mode Launcher.exe'))) throw new Error('Нет dist/win-unpacked — сначала npm run dist');
fs.mkdirSync(path.join(UI, 'fonts'), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'assets', 'fonts')).filter(x => x.endsWith('.woff2'))) fs.copyFileSync(path.join(ROOT, 'assets', 'fonts', f), path.join(UI, 'fonts', f));
fs.copyFileSync(path.join(ROOT, 'assets', 'wallpapers', 'night.jpg'), path.join(UI, 'bg.jpg'));
fs.copyFileSync(path.join(ROOT, 'assets', 'brand', 'icon-256.png'), path.join(UI, 'logo.png'));
fs.copyFileSync(path.join(ROOT, 'assets', 'brand', 'icon.ico'), path.join(UI, 'icon.ico'));
const zip = path.join(INS, 'payload.zip'); try { fs.unlinkSync(zip); } catch {}
execFileSync(path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', unpacked, '.'], { stdio: 'inherit' });
fs.writeFileSync(path.join(INS, 'payload.json'), JSON.stringify({ version: pkg.version }));
console.log('payload', (fs.statSync(zip).size / 1048576).toFixed(1), 'MB');
execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js'), '--projectDir', INS, '--win', 'portable'], { stdio: 'inherit' });
const out = path.join(INS, 'dist', 'Sleep-Mode-Setup.exe');
const dest = path.join(ROOT, 'dist', `Sleep.Mode.Launcher-Setup-${pkg.version}.exe`);
fs.copyFileSync(out, dest); console.log('ready', dest, (fs.statSync(dest).size / 1048576).toFixed(1), 'MB');
