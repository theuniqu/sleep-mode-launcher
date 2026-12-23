// Запрос к ИИ через прокси: HTTP CONNECT и SOCKS5 (с логином и паролем), без внешних зависимостей.
// Нужен игрокам из РФ, где прямые адреса ИИ-сервисов недоступны.
import net from 'node:net'
import tls from 'node:tls'
import http from 'node:http'
import https from 'node:https'

export interface ProxyCfg { scheme: 'http' | 'https' | 'socks5'; host: string; port: number; user?: string; pass?: string }

/** «host:port», «http://u:p@host:port», «socks5://host:1080» (socks5h и socks считаются SOCKS5). Пусто — прокси нет. */
export function parseProxy(input: string | undefined | null): ProxyCfg | null {
  const s = (input ?? '').trim()
  if (!s) return null
  const u = new URL(/^[a-z0-9+.-]+:\/\//i.test(s) ? s : 'http://' + s)
  const sch = u.protocol.replace(':', '').toLowerCase()
  const scheme = sch === 'https' ? 'https' : sch.startsWith('socks') ? 'socks5' : sch === 'http' ? 'http' : null
  if (!scheme) throw new Error('Прокси: поддерживаются http://, https:// и socks5://')
  const port = Number(u.port || (scheme === 'socks5' ? 1080 : scheme === 'https' ? 443 : 8080))
  if (!u.hostname || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Прокси: неверный адрес или порт')
  return { scheme, host: u.hostname.replace(/^\[|\]$/g, ''), port, user: u.username ? decodeURIComponent(u.username) : undefined, pass: u.password ? decodeURIComponent(u.password) : undefined }
}

/** Без пароля, чтобы показывать в интерфейсе. */
export const maskProxy = (input: string): string => { try { const c = parseProxy(input); return c ? `${c.scheme}://${c.user ? c.user + ':***@' : ''}${c.host}:${c.port}` : '' } catch { return '' } }

/** Накопитель входящих байт с ожиданием нужного количества. */
class Reader {
  private buf = Buffer.alloc(0)
  private waiter: (() => void) | null = null
  private err: Error | null = null
  constructor(private sock: net.Socket) {
    sock.on('data', d => { this.buf = Buffer.concat([this.buf, d]); this.waiter?.() })
    sock.on('error', e => { this.err = e; this.waiter?.() })
    sock.on('close', () => { this.err ??= new Error('Прокси закрыл соединение'); this.waiter?.() })
  }
  private async until(ok: () => boolean): Promise<void> {
    while (!ok()) {
      if (this.err) throw this.err
      await new Promise<void>(r => { this.waiter = r })
    }
  }
  async take(n: number): Promise<Buffer> { await this.until(() => this.buf.length >= n); const out = this.buf.subarray(0, n); this.buf = this.buf.subarray(n); return out }
  async head(): Promise<string> {
    await this.until(() => this.buf.includes('\r\n\r\n') || this.buf.length > 16384)
    const i = this.buf.indexOf('\r\n\r\n'); if (i < 0) throw new Error('Прокси ответил непонятно')
    const out = this.buf.subarray(0, i).toString('latin1'); this.buf = this.buf.subarray(i + 4); return out
  }
  /** Всё, что пришло сверх ожидаемого, возвращается в сокет, чтобы TLS его увидел. */
  release(): void { this.sock.removeAllListeners('data'); this.sock.removeAllListeners('error'); this.sock.removeAllListeners('close'); if (this.buf.length) this.sock.unshift(this.buf); this.waiter = null }
}

function open(cfg: ProxyCfg, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = cfg.scheme === 'https' ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host }) : net.connect(cfg.port, cfg.host)
    const t = setTimeout(() => { sock.destroy(); reject(new Error('Прокси не отвечает')) }, timeoutMs)
    sock.once(cfg.scheme === 'https' ? 'secureConnect' : 'connect', () => { clearTimeout(t); resolve(sock) })
    sock.once('error', e => { clearTimeout(t); reject(new Error('Прокси недоступен: ' + e.message)) })
  })
}

/** Туннель до host:port через прокси. */
export async function tunnel(cfg: ProxyCfg, host: string, port: number, timeoutMs = 15000): Promise<net.Socket> {
  const sock = await open(cfg, timeoutMs)
  const r = new Reader(sock)
  const timer = setTimeout(() => sock.destroy(new Error('Прокси не ответил вовремя')), timeoutMs)
  try {
    if (cfg.scheme === 'socks5') {
      const auth = Boolean(cfg.user)
      sock.write(Buffer.from(auth ? [5, 2, 0, 2] : [5, 1, 0]))
      const choice = (await r.take(2))[1]
      if (choice === 2) {
        if (!auth) throw new Error('Прокси требует логин и пароль')
        const u = Buffer.from(cfg.user ?? ''), p = Buffer.from(cfg.pass ?? '')
        if (u.length > 255 || p.length > 255) throw new Error('Слишком длинный логин или пароль прокси')
        sock.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]))
        if ((await r.take(2))[1] !== 0) throw new Error('Прокси: неверный логин или пароль')
      } else if (choice !== 0) throw new Error('Прокси: не поддерживает нужный способ входа')
      const h = Buffer.from(host)
      if (h.length > 255) throw new Error('Слишком длинный адрес')
      sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]))
      const rep = await r.take(4)
      if (rep[1] !== 0) throw new Error(`Прокси отказал в соединении (код ${rep[1]})`)
      const atyp = rep[3]
      await r.take(atyp === 1 ? 6 : atyp === 4 ? 18 : (await r.take(1))[0]! + 2)
    } else {
      const lines = [`CONNECT ${host}:${port} HTTP/1.1`, `Host: ${host}:${port}`]
      if (cfg.user) lines.push('Proxy-Authorization: Basic ' + Buffer.from(`${cfg.user}:${cfg.pass ?? ''}`).toString('base64'))
      sock.write(lines.join('\r\n') + '\r\n\r\n')
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(await r.head())?.[1]
      if (status === '407') throw new Error('Прокси: неверный логин или пароль')
      if (status !== '200') throw new Error(`Прокси отказал в соединении (HTTP ${status ?? '?'})`)
    }
    r.release()
    return sock
  } catch (e) { sock.destroy(); throw e } finally { clearTimeout(timer) }
}

export interface PostOptions { headers?: Record<string, string>; proxy?: ProxyCfg | null; timeoutMs?: number; maxBytes?: number; signal?: AbortSignal }

/** POST JSON; прямое соединение или через прокси. Адрес только https (http допускается для локального). */
export async function postJson(url: string, body: unknown, o: PostOptions = {}): Promise<{ status: number; text: string }> {
  const u = new URL(url)
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('Адрес ИИ должен начинаться с https://')
  const secure = u.protocol === 'https:'
  const port = Number(u.port || (secure ? 443 : 80))
  const timeoutMs = o.timeoutMs ?? 60000
  const payload = Buffer.from(JSON.stringify(body))
  const opts: https.RequestOptions = {
    method: 'POST', hostname: u.hostname, port, path: u.pathname + u.search, timeout: timeoutMs, signal: o.signal,
    headers: { 'content-type': 'application/json', 'content-length': payload.length, 'user-agent': 'SleepModeLauncher/3.0', ...o.headers }
  }
  if (o.proxy && !local) {
    const raw = await tunnel(o.proxy, u.hostname, port, Math.min(timeoutMs, 20000))
    opts.createConnection = () => (secure ? tls.connect({ socket: raw, servername: u.hostname }) : raw)
  }
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request(opts, res => {
      const chunks: Buffer[] = []; let size = 0
      res.on('data', (c: Buffer) => { size += c.length; if (size > (o.maxBytes ?? 1_000_000)) { req.destroy(new Error('Ответ ИИ слишком большой')); return } chunks.push(c) })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('ИИ не ответил вовремя')))
    req.on('error', reject)
    req.end(payload)
  })
}
