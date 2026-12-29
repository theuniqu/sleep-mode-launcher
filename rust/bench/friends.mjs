// node friends.mjs <папка> <rust.exe>: игра с друзьями на живой программе — серверы, код у первого игрока, установка и обновление у второго
import { spawn, execFileSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'
const [base, exe] = process.argv.slice(2), port = 9478
const sleep = ms => new Promise(r => setTimeout(r, ms))
let bad = 0
const test = async (name, f) => { const t0 = Date.now(); try { const r = await f(); if (r === false) bad++; console.log(r === false ? 'СБОЙ' : 'OK  ', name, `${r === true || r === false ? '' : r ?? ''} (${Date.now() - t0} мс)`) } catch (e) { bad++; console.log('СБОЙ', name, String(e.message ?? e).slice(0, 300)) } }
/** Лаунчер одного игрока со своей папкой данных. */
async function player(name, fresh, work) {
  const ud = path.join(base, name)
  if (fresh) { fs.rmSync(ud, { recursive: true, force: true }); fs.mkdirSync(ud, { recursive: true }); fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ discordRpc: false, autoSkinMod: false })) }
  const p = spawn(exe, [], { env: { ...process.env, SML_USERDATA: ud, SML_OLDDATA: path.join(base, 'нет'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'inherit' })
  try {
    let t; for (let i = 0; i < 300 && !t; i++) { await sleep(60); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page' && /tauri/.test(x.url)) } catch {} }
    const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let n = 0; const w = {}
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) w[d.id]?.(d) }
    const cdp = (method, params = {}) => new Promise(r => { const id = ++n; w[id] = r; ws.send(JSON.stringify({ id, method, params })) })
    const ev = async e => { const r = (await cdp('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true, userGesture: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result?.value }
    const raw = (ch, ...a) => ev(`window.api.call(${[ch, ...a].map(x => JSON.stringify(x)).join(',')})`)
    const ok = async (ch, ...a) => { const r = await raw(ch, ...a); if (r?.ok === false) throw new Error(r.error); return r }
    const shot = async f => fs.writeFileSync(path.join(base, f + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
    const click = (sel, text) => ev(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(sel)})].find(b=>b.textContent.includes(${JSON.stringify(text)}));b.click()})()`)
    await sleep(1200)
    await work({ raw, ok, ev, shot, click, mods: i => fs.readdirSync(path.join(ud, 'game', 'instances', i, 'mods')).sort(), ud, reload: async () => { await cdp('Page.reload'); await sleep(1800) } })
    ws.close()
  } finally { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }) } catch {} await sleep(500) }
}
let code, code2, guest
await player('host', true, async h => {
  const id = (await h.raw('inst:save', { name: 'Наша выживалка', mc: '1.21.1', loader: 'fabric' })).at(-1).id
  await test('адрес с командой не принимается', async () => !(await h.raw('servers:set', id, [{ name: 'x', address: '--demo' }])).ok)
  await test('сервер добавлен', async () => (await h.ok('servers:set', id, [{ name: 'Большой', address: 'mc.hypixel.net' }, { name: 'Нет такого', address: 'net-takogo.aternos.me' }])).instances[0].servers.length === 2)
  await test('сервер отвечает', async () => JSON.stringify((await h.ok('servers:ping', 'mc.hypixel.net')).status))
  await test('выключенный Aternos', async () => { const r = await h.raw('servers:ping', 'net-takogo.aternos.me'); return JSON.stringify(r.status ?? r.error) })
  await test('Radmin VPN', async () => JSON.stringify(await h.ok('servers:network')))
  await h.ok('mods:install', id, 'modmenu', 'mod'); await h.ok('mods:install', id, 'sodium', 'mod'); await h.ok('borya:install', id)
  fs.writeFileSync(path.join(h.ud, 'game', 'instances', id, 'mods', 'moy-mod.jar'), 'не с Modrinth')
  await test('код для друзей', async () => { const r = await h.ok('friends:share', id); code = r.code; console.log('    ', h.mods(id).join(', ')); return r.mods > 0 && r.missing.join() === 'moy-mod.jar' && `модов ${r.mods}, длина ${code.length}` })
  await h.ok('mods:remove', id, h.mods(id).find(f => /sodium/i.test(f))); await h.ok('mods:install', id, 'lithium', 'mod')
  await test('новый код после замены мода', async () => { code2 = (await h.ok('friends:share', id)).code; return code2 !== code })
  await h.reload(); await h.click('.nav-item', 'Сборки'); await sleep(700); await h.click('.inst .btn', 'Открыть'); await sleep(500); await h.click('.tab', 'С друзьями'); await sleep(3500); await h.click('.btn', 'Создать код'); await sleep(2500); await h.shot('friends-tab')
  await test('вкладка «С друзьями»', async () => h.ev(`document.body.innerText.includes('Код для друзей')&&document.querySelector('textarea')?.value.startsWith('SMF1-')`))
})
await player('guest', true, async g => {
  await test('что внутри кода', async () => { const r = await g.ok('friends:preview', code); return r.update === null && `${r.name}, ${r.mc}, модов ${r.mods}, Боря: ${r.borya}` })
  await test('испорченный код', async () => (await g.raw('friends:preview', code.slice(0, -9))).error)
  await test('установка у друга', async () => { const r = await g.ok('friends:join', code); guest = r.instance.id; console.log('    ', g.mods(guest).join(', ')); return r.instance.servers.length === 2 && g.mods(guest).some(f => /sodium/i.test(f)) && g.mods(guest).some(f => /mcfriend/.test(f)) && `скачано ${r.added}` })
  fs.writeFileSync(path.join(g.ud, 'game', 'instances', guest, 'mods', 'svoy.jar'), 'свой')
  await test('обновление у друга', async () => {
    const r = await g.ok('friends:join', code2), m = g.mods(guest); console.log('    ', m.join(', '))
    return r.updated && r.instance.id === guest && !m.some(f => /sodium/i.test(f)) && m.some(f => /lithium/i.test(f)) && m.includes('svoy.jar') && `добавлено ${r.added}, убрано ${r.removed}`
  })
  await test('старый код не откатывает', async () => (await g.raw('friends:join', code)).error)
  await test('повтор того же кода ничего не качает', async () => { const r = await g.ok('friends:join', code2); return r.added === 0 && r.removed === 0 })
  await g.reload(); await g.click('.nav-item', 'Сборки'); await sleep(700); await g.click('.btn', 'Код друга'); await sleep(300)
  await g.ev(`(()=>{const t=document.querySelector('.sheet textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,${JSON.stringify(code2)});t.dispatchEvent(new Event('input',{bubbles:true}))})()`); await sleep(700); await g.shot('friends-code')
  await g.ok('settings:set', { selectedInstance: guest, selectedVersion: '1.21.1', selectedLoader: 'fabric' }); await g.reload(); await g.shot('friends-home')
  await test('кнопка сервера на главной', async () => g.ev(`document.body.textContent.includes('На сервер «Большой»')`))
})
console.log(bad ? `Сбоев: ${bad}` : 'Всё работает'); process.exit(bad ? 1 : 0)
