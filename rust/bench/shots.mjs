// Скриншоты для README: node shots.mjs <папка для png> <программа> [аргументы]. Подходит и для Rust, и для Electron. Данные вымышленные.
import { spawn, execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
const [out, exe, ...rest] = process.argv.slice(2), port = 9481, ud = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-shots-')), day = 864e5, now = Date.now()
const sleep = ms => new Promise(r => setTimeout(r, ms))
const inst = (id, name, mc, loader, icon, hours, ago, favorite = false) => ({ id, name, mc, loader, icon, favorite, created: now - 40 * day, lastPlayed: now - ago * day, playedMs: hours * 36e5 })
fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ discordRpc: false, autoSkinMod: false, festive: 'on', selectedInstance: 'a', activeAccount: 'u', selectedVersion: '1.21.1', selectedLoader: 'fabric', lastSeenVersion: '99.0.0' }))
fs.writeFileSync(path.join(ud, 'instances.json'), JSON.stringify([inst('a', 'Зимняя выживалка', '1.21.1', 'fabric', 'forest', 26, .2, true), inst('b', 'Техно', '1.20.1', 'forge', 'bolt', 41, 2, true), inst('c', 'Приключения', '1.21.1', 'neoforge', 'compass', 8, 5), inst('d', 'Классика', '1.8.9', 'vanilla', 'sword', 3, 12)]))
fs.writeFileSync(path.join(ud, 'accounts.json'), JSON.stringify([{ id: 'u', type: 'offline', name: 'Sleep' }]))
const p = spawn(exe, [...rest, ...(rest.length ? [`--remote-debugging-port=${port}`] : [])], { env: { ...process.env, SML_USERDATA: ud, SML_OLDDATA: path.join(ud, 'нет'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'ignore' })
try {
  let t; for (let i = 0; i < 300 && !t; i++) { await sleep(100); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page' && !/devtools/.test(x.url)) } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let n = 0; const w = {}
  ws.onmessage = m => { const d = JSON.parse(m.data); w[d.id]?.(d) }
  const cdp = (method, params = {}) => new Promise(r => { const id = ++n; w[id] = r; ws.send(JSON.stringify({ id, method, params })) })
  const ev = async e => { const r = (await cdp('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result?.value }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1240, height: 800, deviceScaleFactor: 1.5, mobile: false }) // чётче на экранах с большой плотностью
  fs.mkdirSync(out, { recursive: true }); await sleep(3500)
  const nav = async (title, name, wait, scroll) => {
    await ev(`[...document.querySelectorAll('.nav-item')].find(b=>b.textContent.includes(${JSON.stringify(title)})).click()`); await sleep(wait)
    if (scroll) { await ev(`[...document.querySelectorAll('.section-title')].find(b=>b.textContent.includes(${JSON.stringify(scroll)})).scrollIntoView()`); await sleep(500) }
    fs.writeFileSync(path.join(out, name + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); console.log(name)
  }
  await nav('Сборки', 'library', 1500); await nav('Моды', 'mods', 5000); await nav('Что нового', 'news', 1500); await nav('Настройки', 'themes', 1500, 'Оформление'); await nav('Авторские', 'author', 2500)
  await nav('Главная', 'home', 1500) // последней: скин поворачивается, через 1,5 с после открытия он лицом
  ws.close()
} finally { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }) } catch {} await sleep(700); fs.rmSync(ud, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) }
process.exit()
