// Установщик Sleep Mode Launcher: одно тёмное окно в стиле лаунчера, без мастера из шагов и без прав администратора.
// Содержимое лаунчера лежит в payload.zip рядом; распаковка своя (чтение zip + zlib), без внешних программ.
// Тихий режим для автообновления: Setup.exe /S [--updated] [--force-run]
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn, execFile } = require('child_process');

const SILENT = process.argv.some(a => /^(\/S|--silent)$/i.test(a));
const FORCE_RUN = process.argv.includes('--force-run');
const TEST = !!process.env.SML_SETUP_TEST; // инструмент разработки: без ярлыков, реестра и закрытия процессов
const NAME = 'Sleep Mode Launcher', EXE = 'Sleep Mode Launcher.exe';
const resPath = (...p) => path.join(process.resourcesPath || __dirname, ...p);
const isDev = !app.isPackaged;
const PAYLOAD = isDev ? path.join(__dirname, 'payload.zip') : resPath('payload.zip');
const META = (() => { try { return JSON.parse(fs.readFileSync(isDev ? path.join(__dirname, 'payload.json') : resPath('payload.json'), 'utf8')); } catch { return { version: '', files: 0 }; } })();
const defaultDir = () => path.join(process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local'), 'Programs', NAME);
const reg = (args) => new Promise(res => execFile('reg', args, { windowsHide: true }, (e, so) => res(e ? null : String(so))));

// Уже установленная копия (в том числе поставленная прежним установщиком NSIS): берём её папку и тот же ключ в «Приложениях»
async function findInstall() {
  const out = await reg(['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', NAME, '/d']);
  if (!out) return null;
  const blocks = out.split(/\r?\n\r?\n/).filter(b => /DisplayName\s+REG_SZ\s+Sleep Mode Launcher\s*$/m.test(b));
  for (const b of blocks) {
    const key = (b.match(/^(HKEY_CURRENT_USER\\.+)$/m) || [])[1], loc = (b.match(/InstallLocation\s+REG_SZ\s+(.+)$/m) || [])[1];
    if (key) return { key, dir: loc ? loc.trim() : null };
  }
  return null;
}

// ---- распаковка zip ----
function readZipEntries(fd, size) {
  const tail = Buffer.alloc(Math.min(size, 66000)); fs.readSync(fd, tail, 0, tail.length, size - tail.length);
  let e = -1; for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Повреждённый пакет установки');
  const total = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
  const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOff);
  const list = []; let p = 0;
  for (let i = 0; i < total; i++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('Повреждённый каталог пакета');
    const method = cd.readUInt16LE(p + 10), csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24), nlen = cd.readUInt16LE(p + 28), elen = cd.readUInt16LE(p + 30), clen = cd.readUInt16LE(p + 32), lho = cd.readUInt32LE(p + 42);
    list.push({ name: cd.slice(p + 46, p + 46 + nlen).toString('utf8'), method, csize, usize, lho });
    p += 46 + nlen + elen + clen;
  }
  return list;
}
function readEntry(fd, en) {
  const h = Buffer.alloc(30); fs.readSync(fd, h, 0, 30, en.lho);
  const start = en.lho + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
  const data = Buffer.alloc(en.csize); fs.readSync(fd, data, 0, en.csize, start);
  return en.method === 0 ? data : zlib.inflateRawSync(data);
}

async function install(opts, progress) {
  process.noAsar = true; // иначе Electron принимает resources/app.asar за архив и не даёт его записать или удалить
  try { return await installInner(opts, progress); } finally { process.noAsar = false; }
}
async function installInner({ dir, desktop = true, startMenu = true }, progress) {
  const root = dir;
  progress({ stage: 'prepare', pct: 0, text: 'Подготовка…' });
  if (!TEST) await new Promise(r => execFile('taskkill', ['/F', '/IM', EXE], { windowsHide: true }, () => r())); // закрываем запущенный лаунчер
  await new Promise(r => setTimeout(r, 600));
  if (fs.existsSync(path.join(root, EXE))) { // обновление: удаляем прежние файлы программы (данные игрока лежат в другом месте)
    for (let i = 0; i < 8; i++) { try { fs.rmSync(root, { recursive: true, force: true }); break; } catch (e) { if (i === 7) throw new Error('Не удалось заменить файлы: закройте лаунчер и повторите'); await new Promise(r => setTimeout(r, 500)); } }
  }
  fs.mkdirSync(root, { recursive: true });
  const fd = fs.openSync(PAYLOAD, 'r'); const entries = readZipEntries(fd, fs.fstatSync(fd).size);
  const totalBytes = entries.reduce((s, x) => s + x.usize, 0) || 1; let done = 0, last = 0;
  for (const en of entries) {
    const rel = en.name.replace(/\\/g, '/'); if (rel.split('/').some(s => s === '..')) continue;
    const out = path.join(root, rel);
    if (rel.endsWith('/')) { fs.mkdirSync(out, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, readEntry(fd, en)); done += en.usize;
    const now = Date.now(); if (now - last > 60) { last = now; progress({ stage: 'copy', pct: Math.min(96, Math.round(done / totalBytes * 96)), text: 'Установка…', file: path.basename(rel) }); await new Promise(r => setImmediate(r)); }
  }
  fs.closeSync(fd);
  progress({ stage: 'finish', pct: 97, text: 'Завершение…' });
  const exe = path.join(root, EXE);
  if (!fs.existsSync(exe)) throw new Error('Установка не завершилась: не найден ' + EXE);
  const link = { target: exe, cwd: root, icon: exe, iconIndex: 0, description: NAME };
  const sm = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', NAME + '.lnk');
  if (TEST) { progress({ stage: 'done', pct: 100, text: 'Готово' }); return exe; }
  try { if (startMenu) shell.writeShortcutLink(sm, 'create', link); } catch {}
  try { if (desktop) shell.writeShortcutLink(path.join(require('os').homedir(), 'Desktop', NAME + '.lnk'), 'create', link); } catch {}
  // запись в «Приложения»: берём ключ прежней установки, чтобы не плодить дубликаты
  const prev = await findInstall(); const key = prev ? prev.key : 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SleepModeLauncher';
  for (const [n, t, v] of [['DisplayName', 'REG_SZ', NAME], ['DisplayVersion', 'REG_SZ', META.version || ''], ['Publisher', 'REG_SZ', 'Sleep Mode'], ['InstallLocation', 'REG_SZ', root], ['DisplayIcon', 'REG_SZ', exe],
    ['UninstallString', 'REG_SZ', `"${exe}" --uninstall`], ['QuietUninstallString', 'REG_SZ', `"${exe}" --uninstall --quiet`], ['NoModify', 'REG_DWORD', '1'], ['NoRepair', 'REG_DWORD', '1'], ['EstimatedSize', 'REG_DWORD', String(Math.round(totalBytes / 1024))]])
    await reg(['add', key, '/v', n, '/t', t, '/d', v, '/f']);
  progress({ stage: 'done', pct: 100, text: 'Готово' });
  return exe;
}
const launch = (exe) => { try { spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) }).unref(); } catch {} };

// ---- окно ----
let win;
function createWindow(initialDir, existing) {
  win = new BrowserWindow({
    width: 780, height: 480, resizable: false, maximizable: false, fullscreenable: false, frame: false, show: false, backgroundColor: '#090c15', title: NAME + ' — установка',
    icon: path.join(__dirname, 'ui', 'logo.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'), { query: { dir: initialDir, version: META.version || '', update: existing ? '1' : '' } });
  win.once('ready-to-show', () => win.show());
}

app.whenReady().then(async () => {
  const found = await findInstall();
  const dir = (found && found.dir && fs.existsSync(found.dir)) ? found.dir : defaultDir();
  if (SILENT) { // автообновление: без окна
    try { const exe = await install({ dir: process.env.SML_SETUP_DIR || dir, desktop: false, startMenu: false }, () => {}); if (FORCE_RUN) launch(exe); app.exit(0); } catch (e) { app.exit(3); }
    return;
  }
  ipcMain.handle('setup:chooseDir', async (_e, cur) => { const r = await dialog.showOpenDialog(win, { title: 'Папка установки', defaultPath: cur, properties: ['openDirectory', 'createDirectory'] }); if (r.canceled || !r.filePaths[0]) return null; const p = r.filePaths[0]; return path.basename(p).toLowerCase() === NAME.toLowerCase() ? p : path.join(p, NAME); });
  ipcMain.handle('setup:install', async (_e, opts) => { try { const exe = await install(opts, p => win && !win.isDestroyed() && win.webContents.send('setup:progress', p)); return { ok: true, exe }; } catch (e) { return { ok: false, error: e.message }; } });
  ipcMain.handle('setup:launch', (_e, exe) => { launch(exe); setTimeout(() => app.quit(), 300); });
  ipcMain.on('setup:close', () => app.quit());
  ipcMain.on('setup:min', () => win && win.minimize());
  createWindow(process.env.SML_SETUP_DIR || dir, !!found);
  if (process.env.SML_SETUP_SHOT) { // инструмент разработки: снимки трёх состояний окна
    const fsx = require('fs'), shot = async (n) => { await new Promise(r => setTimeout(r, 900)); win.webContents.invalidate(); await new Promise(r => setTimeout(r, 300)); fsx.writeFileSync(process.env.SML_SETUP_SHOT + n + '.png', (await win.webContents.capturePage()).toPNG()); };
    win.webContents.once('did-finish-load', async () => { await shot('1'); await win.webContents.executeJavaScript("document.querySelector('#go').click()"); await new Promise(r => setTimeout(r, 700)); await shot('2'); await new Promise(r => setTimeout(r, 12000)); await shot('3'); app.quit(); });
  }
});
app.on('window-all-closed', () => app.quit());
