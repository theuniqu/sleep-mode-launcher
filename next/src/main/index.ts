// Жизненный цикл: одно окно, сворачивание в трей вместо закрытия, один экземпляр приложения.
import { app, BrowserWindow, Menu, Tray, dialog, nativeImage, nativeTheme, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { registerIpc } from './ipc'
import { migrateData } from './engine/migrate'
import { runHidden } from './hidden'
import { getSettings } from './store'

let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

// Инструмент разработки: отдельная папка данных (переживает перезапуск через скрипт обновления, где аргументы теряются)
if (process.env['SML_USERDATA']) app.setPath('userData', process.env['SML_USERDATA'])

// Удаление программы (вызывается из «Приложений» Windows): убирает ярлыки, запись в реестре и папку программы.
const UNINSTALL = process.argv.includes('--uninstall')
if (UNINSTALL) {
  void app.whenReady().then(async () => {
    const quiet = process.argv.includes('--quiet')
    let wipe = false
    if (!quiet) {
      const r = await dialog.showMessageBox({ type: 'question', title: 'Sleep Mode Launcher', message: 'Удалить Sleep Mode Launcher?', detail: 'Миры, сборки и настройки останутся на диске, если не отметить пункт ниже.', buttons: ['Удалить', 'Отмена'], defaultId: 0, cancelId: 1, checkboxLabel: 'Удалить также данные лаунчера (миры, сборки, настройки)', checkboxChecked: false })
      if (r.response !== 0) return app.exit(0)
      wipe = r.checkboxChecked
    }
    const dir = path.dirname(process.execPath)
    for (const l of [path.join(os.homedir(), 'Desktop', 'Sleep Mode Launcher.lnk'), path.join(process.env['APPDATA'] ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Sleep Mode Launcher.lnk')]) { try { fs.unlinkSync(l) } catch { /* ярлыка нет */ } }
    const keys = await new Promise<string>(res => execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'Sleep Mode Launcher', '/d'], { windowsHide: true }, (_e, so) => res(String(so ?? ''))))
    for (const m of keys.matchAll(/^(HKEY_CURRENT_USER\\.+)$/gm)) execFile('reg', ['delete', m[1]!.trim(), '/f'], { windowsHide: true }, () => undefined)
    const del = ['@echo off', 'ping 127.0.0.1 -n 3 >nul', `rmdir /s /q "${dir}"`]
    if (wipe) del.push(`rmdir /s /q "${app.getPath('userData')}"`)
    const script = path.join(os.tmpdir(), 'sml-uninstall.cmd')
    fs.writeFileSync(script, del.join('\r\n') + '\r\n')
    runHidden(script)
    if (!quiet) await dialog.showMessageBox({ type: 'info', title: 'Sleep Mode Launcher', message: 'Лаунчер удалён.' })
    app.exit(0)
  })
} else if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => showWindow())
app.on('before-quit', () => { quitting = true })

const isDark = () => { const t = getSettings().theme; return t === 'dark' || (t === 'auto' && nativeTheme.shouldUseDarkColors) }

/** Значок приложения: лежит в build/ рядом с package.json (в упакованной версии — внутри asar). */
const appIcon = () => nativeImage.createFromPath(path.join(app.getAppPath(), 'build', 'icon-256.png'))

/** Показывает окно из трея или из свёрнутого состояния и выводит его на передний план. */
function showWindow(): void {
  if (!win || win.isDestroyed()) { createWindow(); return }
  if (win.isMinimized()) win.restore()
  win.show()
  if (win.isMinimized()) win.restore() // после minimize()+hide() show() может оставить окно свёрнутым
  // Windows не отдаёт фокус окну, запущенному «из фона»: кратковременное «поверх всех» выводит его вперёд
  win.setAlwaysOnTop(true); win.focus(); win.setAlwaysOnTop(false)
  app.focus({ steal: true })
  win.webContents.invalidate() // после трея иногда остаётся неперерисованный кадр
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 980, minHeight: 640, show: false, title: 'Sleep Mode Launcher', icon: appIcon(),
    backgroundColor: isDark() ? '#161316' : '#eef1f6', titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: isDark() ? '#ffffff' : '#1d1d1f', height: 44 },
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  })
  win.setMenuBarVisibility(false)
  // Первый показ: событие ready-to-show иногда не приходит, и окно оставалось невидимым в трее. Поэтому есть запасные пути.
  let revealed = false
  const reveal = (): void => {
    if (revealed || process.env['SML_SHOT'] || !win || win.isDestroyed()) return
    revealed = true; showWindow()
  }
  win.once('ready-to-show', reveal)
  win.webContents.once('did-finish-load', () => setTimeout(reveal, 400))
  setTimeout(reveal, 5000)
  const shotFile = process.env['SML_SHOT'] // инструмент разработки: снимок окна без показа пользователю
  if (shotFile) {
    win.webContents.once('did-finish-load', () => setTimeout(() => { void (async () => {
      const w = win; if (!w) return
      const evalCode = process.env['SML_EVAL']; if (evalCode) { try { await w.webContents.executeJavaScript(evalCode) } catch (e) { fs.writeFileSync(shotFile + '.err.txt', String(e)) } await new Promise(r => setTimeout(r, Number(process.env['SML_WAIT'] ?? 1500))) }
      const probe = process.env['SML_PROBE']; if (probe) fs.writeFileSync(shotFile + '.txt', String(await w.webContents.executeJavaScript(probe)))
      w.webContents.invalidate(); await new Promise(r => setTimeout(r, 400))
      fs.writeFileSync(shotFile, (await w.webContents.capturePage()).toPNG()); quitting = true; app.quit()
    })() }, 2500))
  }
  win.on('minimize', ((e: Electron.Event) => { e.preventDefault(); win?.hide() }) as () => void)
  win.on('close', (e: Electron.Event) => { if (!quitting) { e.preventDefault(); win?.hide() } })
  win.on('closed', () => { win = null })
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' } })
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl); else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

function createTray(): void {
  tray = new Tray(appIcon().resize({ width: 16, height: 16 }))
  tray.setToolTip('Sleep Mode Launcher')
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Открыть', click: showWindow }, { type: 'separator' }, { label: 'Выход', click: () => { quitting = true; app.quit() } }]))
  tray.on('click', () => (win?.isVisible() ? win.hide() : showWindow()))
}

void app.whenReady().then(() => {
  if (UNINSTALL) return
  try { migrateData(app.getPath('userData')) } catch { /* данные останутся как есть, резервная копия не тронута */ }
  const ipc = registerIpc(() => win, () => { quitting = true; app.quit() }, {
    // На время игры лаунчер прячется в трей (если включено), после выхода из игры возвращается
    gameStatus: s => {
      if (!getSettings().hideOnLaunch || process.env['SML_SHOT']) return
      if (s.state === 'running') win?.hide()
      else if (s.state === 'exited') showWindow()
    }
  })
  app.on('will-quit', () => ipc.stop())
  createTray()
  createWindow()
})
app.on('window-all-closed', () => { if (quitting) app.quit() })
