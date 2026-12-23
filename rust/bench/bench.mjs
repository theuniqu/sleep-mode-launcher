// node bench.mjs <папка> <electron.exe> <rust.exe>: чередует запуски, меряет первый кадр и память дерева процессов
import { spawn, execFileSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'
const [base, el, rs] = process.argv.slice(2); const N = 5
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tree = pid => JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `
$all=Get-CimInstance Win32_Process | Select ProcessId,ParentProcessId; $ids=@(${pid}); $i=0
while($i -lt $ids.Count){ $all | ?{ $_.ParentProcessId -eq $ids[$i] -and $ids -notcontains $_.ProcessId } | %{ $ids+=$_.ProcessId }; $i++ }
$p=Get-CimInstance Win32_PerfRawData_PerfProc_Process | ?{ $ids -contains $_.IDProcess }
@{n=@($p).Count; priv=($p|Measure-Object WorkingSetPrivate -Sum).Sum} | ConvertTo-Json -Compress`], { encoding: 'utf8' }))
async function one(kind, i, port) {
  const ud = path.join(base, `ud-${kind}`); if (i === 0) fs.rmSync(ud, { recursive: true, force: true })
  const env = { ...process.env, SML_USERDATA: ud }; const args = []
  if (kind === 'rust') env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`; else args.push(`--remote-debugging-port=${port}`)
  const t0 = Date.now(); const p = spawn(kind === 'rust' ? rs : el, args, { env, stdio: 'ignore' })
  try {
    let t; while (!t) { if (Date.now() - t0 > 20000) throw new Error('нет страницы ' + kind); await sleep(40); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page' && /index\.html|tauri/.test(x.url)) } catch {} }
    const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let n = 0; const w = {}
    ws.onmessage = m => { const d = JSON.parse(m.data); w[d.id]?.(d.result) }
    const cdp = (method, params = {}) => new Promise(r => { const id = ++n; w[id] = r; ws.send(JSON.stringify({ id, method, params })) })
    const ev = async e => (await cdp('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value
    let fcp; for (let k = 0; k < 200 && !fcp; k++) { fcp = await ev(`(()=>{const e=performance.getEntriesByName('first-contentful-paint')[0];return e&&document.querySelector('#root')?.childElementCount?performance.timeOrigin+e.startTime:0})()`); if (!fcp) await sleep(40) }
    await sleep(5000); const mem = tree(p.pid)
    if (i === N - 1) { const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(base, kind + '.png'), Buffer.from(s.data, 'base64')); console.log(kind, 'versions:', await ev(`window.api.call('versions:list').then(r=>r.ok+' '+r.versions?.length)`)) }
    ws.close(); return { ms: Math.round(fcp - t0), mb: Math.round(mem.priv / 1048576), procs: mem.n }
  } finally { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }) } catch {} await sleep(800) }
}
const out = { electron: [], rust: [] }
for (let i = 0; i < N; i++) for (const k of ['electron', 'rust']) out[k].push(await one(k, i, 9400 + i * 2 + (k === 'rust' ? 1 : 0)))
const med = a => { const s = a.slice().sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : Math.round((s[h - 1] + s[h]) / 2) }
for (const k in out) console.log(k, JSON.stringify(out[k]), '| медиана без первого:', med(out[k].slice(1).map(x => x.ms)), 'мс', med(out[k].map(x => x.mb)), 'МБ')
