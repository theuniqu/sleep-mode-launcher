// node migrate.mjs <папка данных Electron> <новая папка> <rust.exe>: перенос на живой программе. Данные берите тестовые: сборка «aaa», токены зашифрованы safeStorage
import { spawn, execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'
const [old, ud, exe] = process.argv.slice(2), port = 9478, sleep = ms => new Promise(r => setTimeout(r, ms))
fs.rmSync(ud, { recursive: true, force: true })
const sum = list => list.map(f => f + (fs.existsSync(path.join(old, f)) ? createHash('sha1').update(fs.readFileSync(path.join(old, f))).digest('hex') : ' удалён'))
const files = fs.readdirSync(old, { recursive: true }).map(String).filter(f => fs.statSync(path.join(old, f)).isFile()) // в общую папку игры новый лаунчер вправе добавлять своё
const before = sum(files); let bad = 0
const say = (ok, name, more = '') => { if (!ok) bad++; console.log(ok ? 'OK  ' : 'СБОЙ', name, more) }
async function open(f) {
  const p = spawn(exe, [], { env: { ...process.env, SML_USERDATA: ud, SML_OLDDATA: old, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'ignore' })
  try {
    let t; for (let i = 0; i < 200 && !t; i++) { await sleep(80); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page' && /tauri/.test(x.url)) } catch {} }
    const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let n = 0; const w = {}; ws.onmessage = m => { const d = JSON.parse(m.data); w[d.id]?.(d) }
    const cdp = (method, params = {}) => new Promise(r => { const id = ++n; w[id] = r; ws.send(JSON.stringify({ id, method, params })) })
    const ev = async e => (await cdp('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.result?.value
    await sleep(1500); await f((ch, ...a) => ev(`window.api.call(${[ch, ...a].map(x => JSON.stringify(x)).join(',')})`), ev, async name => fs.writeFileSync(path.join(ud, name), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')))
  } finally { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }) } catch {} await sleep(700) }
}
await open(async (call, ev, shot) => {
  const s = await call('settings:get'), inst = await call('inst:list'), acc = await call('acc:list'), ai = await call('ai:get')
  say(inst.length === 2 && inst[0].name === 'Мир игрока' && inst[0].playedMs === 7200000, 'сборки', inst.map(i => i.name).join(', '))
  say(acc.list.length === 2 && acc.active === 'ms' && !JSON.stringify(acc).includes('refresh'), 'аккаунты', acc.list.map(a => a.name).join(', '))
  say(JSON.parse(fs.readFileSync(path.join(ud, 'accounts.json')))[0].refresh.startsWith('dpapi:'), 'токен расшифрован и зашифрован заново')
  say(ai.keySet && ai.model === 'test-model' && ai.proxy.includes('127.0.0.1') && !ai.proxy.includes('pass'), 'ИИ: ключ и прокси', ai.proxy)
  say(s.accent === '#7FBDB8' && path.resolve(s.gameDir) === path.resolve(old, 'game'), 'настройки и папка игры')
  say((await call('worlds:list', 'aaa')).worlds.length === 1 && (await call('mods:list', 'aaa')).mods.length === 1, 'мир и мод на месте')
  await ev(`[...document.querySelectorAll('.nav-item')].find(b=>b.textContent.includes('Сборки')).click()`); await sleep(1200); await shot('lib.png')
  await call('inst:save', { id: 'bbb', name: 'Переименована' })
})
await open(async call => say((await call('inst:list')).some(i => i.name === 'Переименована'), 'второй запуск не затирает изменения'))
const changed = sum(files).filter((x, i) => x !== before[i]); say(!changed.length, 'старые файлы не изменились', changed.join(' '))
console.log(bad ? `Сбоев: ${bad}` : 'Перенос работает'); process.exitCode = bad ? 1 : 0
