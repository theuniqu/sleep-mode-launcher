// Жизненный цикл приложения: окно, трей, скрытие вместо сворачивания, выгрузка интерфейса из памяти.
const { app, BrowserWindow, nativeTheme, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const ipc = require('./ipc');

const ROOT = path.join(__dirname, '..', '..');
const INDEX = path.join(ROOT, 'src', 'renderer', 'index.html');
const isDark = (t) => t === 'dark' || (t === 'auto' && nativeTheme.shouldUseDarkColors);

let win = null, tray = null, quitting = false, freeTimer = null;

// Удаление программы (вызывается из «Приложений» Windows): убирает ярлыки, запись в реестре и папку программы.
if (process.argv.includes('--uninstall')) {
  const { dialog } = require('electron'), cp = require('child_process');
  app.whenReady().then(async () => {
    const quiet = process.argv.includes('--quiet'); let wipe = false;
    if (!quiet) {
      const r = await dialog.showMessageBox({ type: 'question', title: 'Sleep Mode Launcher', message: 'Удалить Sleep Mode Launcher?', detail: 'Миры, сборки и настройки останутся на диске, если не отметить пункт ниже.', buttons: ['Удалить', 'Отмена'], defaultId: 0, cancelId: 1, checkboxLabel: 'Удалить также данные лаунчера (миры, сборки, настройки)', checkboxChecked: false });
      if (r.response !== 0) return app.exit(0); wipe = r.checkboxChecked;
    }
    const dir = path.dirname(process.execPath), os = require('os');
    for (const l of [path.join(os.homedir(), 'Desktop', 'Sleep Mode Launcher.lnk'), path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Sleep Mode Launcher.lnk')]) { try { fs.unlinkSync(l); } catch {} }
    const keys = await new Promise(res => cp.execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'Sleep Mode Launcher', '/d'], { windowsHide: true }, (e, so) => res(String(so || ''))));
    for (const m of keys.matchAll(/^(HKEY_CURRENT_USER\\.+)$/gm)) cp.execFile('reg', ['delete', m[1].trim(), '/f'], { windowsHide: true }, () => {});
    const del = [`ping 127.0.0.1 -n 3 >nul`, `rmdir /s /q "${dir}"`]; if (wipe) del.push(`rmdir /s /q "${app.getPath('userData')}"`);
    cp.spawn('cmd.exe', ['/c', del.join(' & ')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    if (!quiet) await dialog.showMessageBox({ type: 'info', title: 'Sleep Mode Launcher', message: 'Лаунчер удалён.' });
    app.exit(0);
  });
} else if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => showWindow());
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (quitting) app.quit(); });

const HEADLESS = !!process.env.SML_SHOT && !process.env.SML_SHOW; // тестовые снимки экрана: окно не показываем пользователю
function reveal() {
  if (HEADLESS || !win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus();
  repaintSoon();
}
// После скрытия в трей окно на Windows иногда показывается пустым (белым): принудительно перерисовываем,
// а если интерфейс не отвечает — перезагружаем страницу.
function repaintSoon() {
  const w = win; if (!w) return;
  const kick = () => { if (!w || w.isDestroyed() || !w.isVisible()) return; try { w.webContents.invalidate(); const b = w.getBounds(); if (!w.isMaximized() && !w.isFullScreen()) { w.setBounds({ ...b, width: b.width + 1 }); w.setBounds(b); } } catch {} };
  kick(); setTimeout(kick, 120); setTimeout(kick, 500);
  setTimeout(async () => {
    if (!w || w.isDestroyed() || !w.isVisible()) return;
    let ok = false; try { ok = await Promise.race([w.webContents.executeJavaScript('window.__ready === true'), new Promise(r => setTimeout(() => r(false), 1500))]); } catch {}
    if (!ok) { try { w.webContents.reloadIgnoringCache(); } catch {} }
  }, 1200);
}
function showWindow() {
  if (!win) return createWindow();
  clearTimeout(freeTimer);
  reveal();
}
function hideToTray() {
  if (win.isMinimized()) win.restore(); // иначе свёрнутое состояние переносится и окно открывается свёрнутым
  win.hide();
  clearTimeout(freeTimer);
  // Через 30 с скрытое окно уничтожается вместе с процессами интерфейса и GPU (освобождает память);
  // в трее остаётся только главный процесс, при открытии окно создаётся заново.
  freeTimer = setTimeout(() => { if (win && !win.isVisible()) win.destroy(); }, 30000);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'brand', 'icon-32.png')));
  tray.setToolTip('Sleep Mode Launcher');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть', click: showWindow },
    { type: 'separator' },
    { label: 'Выход', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('click', () => (win && win.isVisible() ? hideToTray() : showWindow()));
}

function createWindow() {
  const s = store.getSettings();
  nativeTheme.themeSource = s.theme === 'auto' ? 'system' : s.theme;
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 980, minHeight: 640, show: false,
    backgroundColor: isDark(s.theme) ? '#0b0c1a' : '#eef1f6', title: 'Sleep Mode Launcher',
    icon: path.join(ROOT, 'assets', 'brand', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: isDark(s.theme) ? '#ffffff' : '#1d1d1f', height: 44 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: !HEADLESS }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(INDEX);
  win.once('ready-to-show', reveal);
  win.webContents.once('did-finish-load', () => { if (win && (!win.isVisible() || win.isMinimized())) reveal(); }); // страховка: ready-to-show может не сработать
  win.on('minimize', (e) => { e.preventDefault(); hideToTray(); });
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); hideToTray(); } });
  win.on('closed', () => { win = null; });
  win.webContents.on('render-process-gone', () => { try { win && !win.isDestroyed() && win.webContents.reloadIgnoringCache(); } catch {} });
  win.on('show', () => repaintSoon());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault(); });

  if (process.env.SML_SELFTEST && !createWindow.tested) { // инструмент разработки: проверка трея и выгрузки интерфейса (один раз)
    createWindow.tested = true;
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const mb = () => Math.round(app.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0) / 1024);
      const out = { memBeforeMb: mb() };
      const shown = () => !!win && win.isVisible() && !win.isMinimized();
      win.minimize(); await sleep(800); out.hiddenAfterMinimize = !!win && !win.isVisible();
      showWindow(); await sleep(1500); out.shownAfterMinimizeRestore = shown();
      win.close(); await sleep(800); out.hiddenAfterClose = !!win && !win.isVisible();
      await sleep(32000); out.windowDestroyedAfter30s = win === null; out.memHiddenMb = mb();
      showWindow(); await sleep(9000); out.shownAfterDestroy = shown(); out.destroyedWinVisible = !!win && win.isVisible(); out.destroyedWinMinimized = !!win && win.isMinimized(); out.destroyedWinFocused = !!win && win.isFocused(); out.url = win ? win.webContents.getURL().slice(-30) : null; out.memRestoredMb = mb();
      fs.writeFileSync(process.env.SML_SELFTEST, JSON.stringify(out, null, 2)); quitting = true; app.quit();
    }, 3000));
  }
  if (process.env.SML_SHOT) { // инструмент разработки: скриншот и выход
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      for (let k = 0; k < 40 && !(await win.webContents.executeJavaScript('window.__ready === true')); k++) await new Promise(r => setTimeout(r, 250));
      if (process.env.SML_EVAL) { await win.webContents.executeJavaScript(process.env.SML_EVAL); await new Promise(r => setTimeout(r, +process.env.SML_WAIT || 900)); }
      if (process.env.SML_POSES) { // серия снимков модели скина под разными углами
        for (const y of process.env.SML_POSES.split(',')) {
          await win.webContents.executeJavaScript(`SML.pages.home.skin.pose(${+y}, -10)`); await new Promise(r => setTimeout(r, 500));
          win.webContents.invalidate(); await new Promise(r => setTimeout(r, 250));
          fs.writeFileSync(process.env.SML_SHOT.replace(/\.png$/, `.${y}.png`), (await win.webContents.capturePage()).toPNG());
        }
      }
      win.webContents.invalidate(); await new Promise(r => setTimeout(r, 400)); // свежий кадр перед снимком
      fs.writeFileSync(process.env.SML_SHOT, (await win.webContents.capturePage()).toPNG()); quitting = true; app.quit();
    }, 2500));
  }
}

app.whenReady().then(() => { if (process.argv.includes('--uninstall')) return;
  ipc.register({ getWindow: () => win, isQuitting: () => quitting, hideWindow: () => { if (win && win.isVisible()) hideToTray(); }, showWindow: () => { if (!win || !win.isVisible()) showWindow(); }, quit: () => { quitting = true; app.quit(); } });
  createTray();
  createWindow();
});
