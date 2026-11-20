// Жизненный цикл: одно окно, сворачивание в трей вместо закрытия, один экземпляр приложения.
import { app, BrowserWindow, Menu, Tray, nativeImage, nativeTheme, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { registerIpc } from './ipc'
import { getSettings } from './store'

let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => showWindow())
app.on('before-quit', () => { quitting = true })

const isDark = () => { const t = getSettings().theme; return t === 'dark' || (t === 'auto' && nativeTheme.shouldUseDarkColors) }

function showWindow(): void {
  if (!win || win.isDestroyed()) { createWindow(); return }
  if (win.isMinimized()) win.restore()
  win.show(); win.focus()
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 980, minHeight: 640, show: false, title: 'Sleep Mode Launcher',
    backgroundColor: isDark() ? '#161316' : '#eef1f6', titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: isDark() ? '#ffffff' : '#1d1d1f', height: 44 },
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  })
  win.setMenuBarVisibility(false)
  win.once('ready-to-show', () => { if (!process.env['SML_SHOT']) win?.show() })
  const shotFile = process.env['SML_SHOT'] // инструмент разработки: снимок окна без показа пользователю
  if (shotFile) {
    win.webContents.once('did-finish-load', () => setTimeout(() => { void (async () => {
      const w = win; if (!w) return
      const evalCode = process.env['SML_EVAL']; if (evalCode) { await w.webContents.executeJavaScript(evalCode); await new Promise(r => setTimeout(r, Number(process.env['SML_WAIT'] ?? 1500))) }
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
  tray = new Tray(nativeImage.createEmpty())
  tray.setToolTip('Sleep Mode Launcher')
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Открыть', click: showWindow }, { type: 'separator' }, { label: 'Выход', click: () => { quitting = true; app.quit() } }]))
  tray.on('click', () => (win?.isVisible() ? win.hide() : showWindow()))
}

void app.whenReady().then(() => {
  registerIpc(() => win, () => { quitting = true; app.quit() })
  createTray()
  createWindow()
})
app.on('window-all-closed', () => { if (quitting) app.quit() })
