import { describe, expect, it, afterEach } from 'vitest'
import net from 'node:net'
import http from 'node:http'
import { redact, validatePlan, extractJson, buildMessages, type AiContext } from '../src/main/engine/aifix'
import { parseProxy, maskProxy, postJson } from '../src/main/engine/aiproxy'

const ctx: AiContext = { modFiles: ['sodium.jar', 'bad-mod.jar', 'x.jar.disabled'], configFiles: ['bad.toml'], totalRamMb: 8192, mc: '1.20.1', loader: 'fabric' }

describe('очистка лога', () => {
  it('убирает ник, имя пользователя, токены, почту и адреса', () => {
    const t = redact('C:\\Users\\Danek\\AppData x --accessToken abc123 --username Danek eyJhbGciOiJI.eyJzdWIiOiIx.SflKxwRJSMeKKF2QT4 mail me@a.ru ip 5.6.7.8:25565 local 127.0.0.1 ver 1.20.1', ['Danek'])
    expect(t).not.toMatch(/Danek|abc123|eyJhb|me@a\.ru|5\.6\.7\.8/)
    expect(t).toContain('127.0.0.1'); expect(t).toContain('1.20.1')
  })
  it('в сообщение ИИ попадает только очищенный лог', () => {
    const m = buildMessages('user=Danek C:\\Users\\Danek\\x', { ...ctx, username: 'Danek' })
    expect(m[1]!.content).not.toContain('Danek')
  })
})

describe('белый список действий', () => {
  it('пропускает известные и отбрасывает выдуманные, чужие файлы и выход из папки', () => {
    const p = validatePlan({ summary: 's', actions: [
      { type: 'disable_mod', file: 'bad-mod.jar' }, { type: 'disable_mod', file: '../evil.jar' }, { type: 'disable_mod', file: 'nope.jar' }, { type: 'disable_mod', file: 'x.jar.disabled' },
      { type: 'set_ram', mb: 99999 }, { type: 'run_command', cmd: 'del /s' }, { type: 'remove_config', file: '..\\..\\x' }, { type: 'remove_config', file: 'bad.toml' }, { type: 'repair_files' }, { type: 'repair_files' }
    ] }, ctx)
    expect(p.actions).toEqual([{ type: 'disable_mod', file: 'bad-mod.jar' }, { type: 'set_ram', mb: 6144 }, { type: 'remove_config', file: 'bad.toml' }, { type: 'repair_files' }])
    expect(p.rejected).toBe(5)
  })
  it('достаёт JSON из ответа с обёрткой', () => {
    expect(extractJson('текст ```json\n{"summary":"ok"}\n``` конец')).toEqual({ summary: 'ok' })
    expect(() => extractJson('нет json')).toThrow()
  })
})

describe('прокси', () => {
  it('разбирает адреса и прячет пароль', () => {
    expect(parseProxy('1.2.3.4:3128')).toMatchObject({ scheme: 'http', port: 3128 })
    expect(parseProxy('socks5://u:p%40ss@h:1080')).toMatchObject({ scheme: 'socks5', user: 'u', pass: 'p@ss' })
    expect(parseProxy('')).toBeNull()
    expect(() => parseProxy('ftp://h:1')).toThrow()
    expect(maskProxy('socks5://u:secret@h:1080')).toBe('socks5://u:***@h:1080')
  })
})

const closers: (() => void)[] = []
afterEach(() => { closers.splice(0).forEach(c => c()) })
const listen = (s: net.Server | http.Server) => new Promise<number>(r => { s.listen(0, '127.0.0.1', () => r((s.address() as net.AddressInfo).port)); closers.push(() => s.close()) })

describe('запрос через прокси', () => {
  it('прямой запрос отправляет JSON и ключ', async () => {
    const api = http.createServer((req, res) => { let b = ''; req.on('data', d => (b += d)); req.on('end', () => res.end(JSON.stringify({ got: JSON.parse(b), auth: req.headers.authorization }))) })
    const r = await postJson(`http://127.0.0.1:${await listen(api)}/x`, { a: 1 }, { headers: { authorization: 'Bearer k' } })
    expect(JSON.parse(r.text)).toEqual({ got: { a: 1 }, auth: 'Bearer k' })
    await expect(postJson('http://example.org/x', {})).rejects.toThrow(/https/)
  })
  it('HTTP CONNECT с паролем открывает туннель', async () => {
    const { tunnel } = await import('../src/main/engine/aiproxy')
    const echo = net.createServer(s => s.on('data', d => s.write(d))); const ep = await listen(echo)
    let auth = ''; let target = ''
    const proxy = http.createServer()
    proxy.on('connect', (req, sock) => { auth = String(req.headers['proxy-authorization']); target = req.url!; const up = net.connect(ep, '127.0.0.1', () => { sock.write('HTTP/1.1 200 OK\r\n\r\n'); up.pipe(sock); sock.pipe(up) }) })
    const sock = await tunnel({ scheme: 'http', host: '127.0.0.1', port: await listen(proxy), user: 'u', pass: 'p' }, 'ai.example', 443)
    const got = await new Promise<string>(res => { sock.once('data', d => res(d.toString())); sock.write('hi') })
    expect(got).toBe('hi'); expect(target).toBe('ai.example:443'); expect(auth).toBe('Basic ' + Buffer.from('u:p').toString('base64')); sock.destroy()
  })
  it('SOCKS5 с логином: рукопожатие проходит', async () => {
    const { tunnel } = await import('../src/main/engine/aiproxy')
    const echo = net.createServer(s => s.on('data', d => s.write(d))); const ep = await listen(echo)
    const socks = net.createServer(s => {
      let step = 0
      s.on('data', d => {
        if (step === 0) { step = 1; s.write(Buffer.from([5, 2])) }
        else if (step === 1) { const ok = d.subarray(2, 2 + d[1]!).toString() === 'user'; step = 2; s.write(Buffer.from([1, ok ? 0 : 1])) }
        else if (step === 2) { step = 3; const up = net.connect(ep, '127.0.0.1', () => { s.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); s.on('data', x => up.write(x)); up.on('data', x => s.write(x)) }) }
      })
    })
    const sp = await listen(socks)
    const sock = await tunnel({ scheme: 'socks5', host: '127.0.0.1', port: sp, user: 'user', pass: 'pw' }, 'example.org', 443)
    const got = await new Promise<string>(res => { sock.once('data', d => res(d.toString())); sock.write('ping') })
    expect(got).toBe('ping'); sock.destroy()
    await expect(tunnel({ scheme: 'socks5', host: '127.0.0.1', port: sp, user: 'bad', pass: 'x' }, 'example.org', 443)).rejects.toThrow(/логин/)
  })
  it('отказ прокси даёт понятную ошибку', async () => {
    const { tunnel } = await import('../src/main/engine/aiproxy')
    const proxy = http.createServer(); proxy.on('connect', (_r, s) => { s.write('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'); s.end() })
    const pp = await listen(proxy)
    await expect(tunnel({ scheme: 'http', host: '127.0.0.1', port: pp }, 'a.b', 443)).rejects.toThrow(/логин/)
  })
})
