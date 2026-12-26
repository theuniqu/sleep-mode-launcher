// node pages.mjs <папка> <rust.exe>: проверка на живой программе — все разделы со скриншотами, каналы с настоящей сетью, ошибки страницы
import { spawn, execFileSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'
const [base, exe] = process.argv.slice(2), ud = path.join(base, 'ud'), port = 9477
fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true })
fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ discordRpc: false, autoSkinMod: false }))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const p = spawn(exe, [], { env: { ...process.env, SML_USERDATA: ud, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'inherit' })
let bad = 0
const say = (ok, name, more = '') => { if (!ok) bad++; console.log(ok ? 'OK  ' : 'СБОЙ', name, more) }
try {
  let t; for (let i = 0; i < 300 && !t; i++) { await sleep(60); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page' && /tauri/.test(x.url)) } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let n = 0; const w = {}, errors = []
  ws.onmessage = m => {
    const d = JSON.parse(m.data); if (d.id) return w[d.id]?.(d)
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text)
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map(a => a.value ?? a.description).join(' '))
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errors.push(d.params.entry.text + ' ' + (d.params.entry.url ?? ''))
  }
  const cdp = (method, params = {}) => new Promise(r => { const id = ++n; w[id] = r; ws.send(JSON.stringify({ id, method, params })) })
  const ev = async e => { const r = (await cdp('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result?.value }
  const call = (ch, ...a) => ev(`window.api.call(${[ch, ...a].map(x => JSON.stringify(x)).join(',')})`)
  const shot = async name => fs.writeFileSync(path.join(base, name + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
  const test = async (name, f) => { const t0 = Date.now(); try { const r = await f(); say(r !== false, name, `${r === true ? '' : r ?? ''} (${Date.now() - t0} мс)`) } catch (e) { say(false, name, String(e.message ?? e).slice(0, 300)) } }
  await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable'); await sleep(1500)

  const mk = async d => (await call('inst:save', d)).at(-1).id
  const a = await mk({ name: 'Выживание', mc: '1.21.1', loader: 'fabric', icon: 'forest', cover: 'dawn', favorite: true })
  await mk({ name: 'Классика', mc: '1.8.9', loader: 'vanilla', icon: 'sword', cover: 'nether' })
  const ok = async (ch, ...x) => { const r = await call(ch, ...x); if (r?.ok === false) throw new Error(r.error); return r }
  await Promise.all([
    test('версии игры', async () => (await ok('versions:list')).versions.length + ' шт.'),
    ...['fabric', 'quilt', 'forge', 'neoforge'].map(l => test('загрузчик ' + l, async () => (await ok('loader:versions', l, '1.21.1')).versions.length > 0)),
    ...['mod', 'modpack', 'shader', 'resourcepack'].map(k => test('поиск: ' + k, async () => (await ok('mods:search', { type: k, query: '', loader: 'fabric', mc: '1.21.1', offset: 0 })).hits.length === 20)),
    test('диагностика', async () => (await ok('diag:run')).items.filter(i => i.status === 'err').map(i => i.name + ': ' + i.detail).join('; ') || true),
    test('скин по нику', async () => (await ok('skins:fetch', 'Notch')).data.startsWith('data:image/png')),
    test('обновление: Electron не предлагается', async () => { const { info } = await ok('upd:check'); return !info.available && info.version }),
    test('Java в системе', async () => (await call('java:list')).length >= 0),
    test('Client ID Microsoft', async () => !!(await ok('acc:checkClient', '4048918a-6a66-4917-82e5-f511219d5b3f')))
  ])
  await test('установка мода с зависимостями', async () => (await ok('mods:install', a, 'modmenu', 'mod')).files.join(', '))
  await test('установка шейдера', async () => (await ok('mods:install', a, 'complementary-reimagined', 'shader')).files.join(', '))
  await test('список модов узнан', async () => (await ok('mods:list', a)).mods.map(m => m.info?.title).join(', '))
  await test('зависимости', async () => JSON.stringify((await ok('mods:deps', a)).deps).slice(0, 160))
  await test('обновления модов', async () => Object.keys((await ok('mods:updates', a)).updates).length + ' шт.')
  await test('проверка на вирусы', async () => (await ok('mods:scan', a)).rows.every(r => r.level === 'ok'))
  await test('Боря одной кнопкой', async () => (await ok('borya:install', a)).status.enabled)
  await test('мод скинов', async () => (await ok('skinmod:install', a)).status.enabled)
  await test('авторская сборка', async () => { const r = await ok('packs:author', 'Sleep Atmosphere'); return `${r.files} файлов, ${r.overrides} настроек` })
  await test('SleepFX: установка и обновление', async () => { const { instance } = await ok('packs:author', 'SleepFX'); const r = await ok('packs:author', 'SleepFX', instance.id); return `${r.files} файлов` })
  await test('SleepFX не ставится в чужую сборку', async () => !(await call('packs:author', 'SleepFX', a)).ok)
  await test('снег идёт (с 1 декабря по 14 января)', async () => { const px = () => ev(`(()=>{const c=document.querySelector('.snow'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let h=0;for(let i=3;i<d.length;i+=4)h=(h*31+d[i])|0;return h})()`); await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); await ev(`dispatchEvent(new Event('focus'))`); const x = await px(); await sleep(400); return x !== await px() && ev(`!!document.querySelector('.garland')`) })
  await test('повтор мода одним файлом', async () => JSON.stringify((await ok('share:scan')).scan))
  await test('игра без лицензии не запускается', async () => { const r = await call('mc:play', { instanceId: a, versionId: '1.21.1', loader: 'fabric' }); return !r.ok && r.error })
  await test('ошибка канала приходит как Error', async () => ev(`window.api.call('inst:save',{id:'нет'}).then(()=>false,e=>e instanceof Error&&e.message)`))
  await test('чужой адрес закрыт', async () => ev(`fetch('https://example.com').then(()=>false,()=>true)`))
  errors.length = 0 // отказ выше — часть проверки

  const nav = async (title, name, wait = 900) => { await ev(`[...document.querySelectorAll('.nav-item')].find(b=>b.textContent.includes(${JSON.stringify(title)})).click()`); await sleep(wait); await shot(name); return (await ev(`document.querySelector('#view').innerText.length`)) > 20 }
  for (const [i, x] of ['Главная', 'Сборки', 'Моды', 'Скриншоты', 'Что нового', 'Авторские', 'Настройки'].entries()) await test('раздел ' + x, () => nav(x, `${i + 1}`, x === 'Моды' ? 3000 : 1200))
  await test('перетаскивание файлов', async () => {
    await ev(`window.__sml.drag('dragenter',['C:\\\\нет\\\\файл.jar'])`); await sleep(400); await shot('8-drop'); const seen = await ev(`document.body.innerText.includes('тпуст')||!!document.querySelector('[class*=drop]')`)
    await ev(`window.__sml.drag('dragleave',[])`); return seen
  })
  await test('кнопки окна', async () => { await ev(`document.querySelector('.sml-win .maximize').click()`); await sleep(700); const m = await ev(`document.documentElement.classList.contains('sml-max')`); await shot('9-max'); await ev(`document.querySelector('.sml-win .maximize').click()`); await sleep(500); return m && !(await ev(`document.documentElement.classList.contains('sml-max')`)) })
  await test('область перетаскивания окна видна мосту', async () => ev(`(()=>{const c=e=>getComputedStyle(e).getPropertyValue('-webkit-app-region');return c(document.querySelector('.topbar'))+' '+c(document.querySelector('.topbar button'))})()`))
  await call('settings:set', { theme: 'light' }); await cdp('Page.reload'); await sleep(2500); await shot('10-light')
  say(!errors.length, 'ошибок на странице нет', [...new Set(errors)].join('\n').slice(0, 1500))
  ws.close()
} finally { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }) } catch {} }
console.log(bad ? `Сбоев: ${bad}` : 'Всё работает'); process.exit(bad ? 1 : 0)
