// Discord Rich Presence без сторонних библиотек: клиент Discord слушает именованный канал discord-ipc-N.
// Без зависимостей от Electron: канал можно подменить в тестах.
import net from 'node:net'

export const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 } as const
export const DEFAULT_PIPE = '\\\\.\\pipe\\discord-ipc-'
/** Application ID «Sleep Mode Launcher» в Discord: публичный идентификатор, не секрет. */
export const APP_ID = '1573020277565292635'

export interface Activity { details: string; state: string; timestamps: { start: number } }

export function pack(op: number, obj: unknown): Buffer {
  const d = Buffer.from(JSON.stringify(obj))
  const b = Buffer.alloc(8 + d.length)
  b.writeInt32LE(op, 0); b.writeInt32LE(d.length, 4); d.copy(b, 8)
  return b
}

/** Разбирает поток на кадры; неполный хвост возвращает в `rest`. */
export function unpack(buf: Buffer): { frames: { op: number; msg: Record<string, unknown> | null }[]; rest: Buffer } {
  const frames: { op: number; msg: Record<string, unknown> | null }[] = []
  let b = buf
  while (b.length >= 8) {
    const op = b.readInt32LE(0), len = b.readInt32LE(4)
    if (len < 0 || len > 1 << 20) return { frames, rest: Buffer.alloc(0) } // мусор в потоке
    if (b.length < 8 + len) break
    let msg: Record<string, unknown> | null = null
    try { msg = JSON.parse(b.subarray(8, 8 + len).toString('utf8')) as Record<string, unknown> } catch { /* не JSON */ }
    frames.push({ op, msg })
    b = b.subarray(8 + len)
  }
  return { frames, rest: Buffer.from(b) }
}

export const validAppId = (id: string): boolean => /^\d{17,20}$/.test(id)

export class DiscordRpc {
  private sock: net.Socket | null = null
  private ready = false
  private buf: Buffer = Buffer.alloc(0)
  private retry: NodeJS.Timeout | null = null
  private activity: Activity | null = null
  private nonce = 0
  private wanted = false
  private clientId = ''
  constructor(private opts: { pipe?: string; retryMs?: number; pid?: number } = {}) {}

  get connected(): boolean { return this.ready }

  start(id: string): void {
    id = id.trim()
    if (!validAppId(id)) return this.stop()
    if (this.wanted && this.clientId === id) return
    this.stop(); this.clientId = id; this.wanted = true; this.connect(0)
  }

  stop(): void {
    this.wanted = false; this.ready = false
    if (this.retry) clearTimeout(this.retry); this.retry = null
    if (this.sock) { try { this.sock.destroy() } catch { /* уже закрыт */ } this.sock = null }
  }

  setActivity(a: Activity | null): void { this.activity = a; this.push() }

  private later(): void {
    if (!this.wanted) return
    this.retry = setTimeout(() => { this.retry = null; this.connect(0) }, this.opts.retryMs ?? 15000)
    this.retry.unref?.()
  }

  private connect(i: number): void {
    if (!this.wanted || this.sock) return
    if (i > 9) return this.later() // Discord не запущен — попробуем позже
    const s = net.createConnection((this.opts.pipe ?? DEFAULT_PIPE) + i)
    let opened = false
    s.on('connect', () => { opened = true; this.sock = s; this.buf = Buffer.alloc(0); s.write(pack(OP.HANDSHAKE, { v: 1, client_id: this.clientId })) })
    s.on('data', d => {
      const r = unpack(Buffer.concat([this.buf, d])); this.buf = r.rest
      for (const { op, msg } of r.frames) {
        if (op === OP.PING) s.write(pack(OP.PONG, msg ?? {}))
        else if (op === OP.CLOSE) { try { s.destroy() } catch { /* уже закрыт */ } }
        else if (msg?.['evt'] === 'READY') { this.ready = true; this.push() }
      }
    })
    s.on('error', () => { if (!opened) this.connect(i + 1) })
    s.on('close', () => { if (this.sock === s) { this.sock = null; this.ready = false; this.later() } })
  }

  private push(): void {
    if (!this.sock || !this.ready) return
    this.sock.write(pack(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: this.opts.pid ?? process.pid, activity: this.activity }, nonce: String(++this.nonce) }))
  }
}

export type Where = { kind: 'world' | 'server'; name: string }

/** По строке лога игры определяет, где игрок: undefined — строка ничего не меняет, null — вышел в меню. */
export function trackWhere(line: string, current: Where | null): Where | null | undefined {
  let m: RegExpMatchArray | null
  if ((m = line.match(/Preparing level "(.+?)"/))) return { kind: 'world', name: m[1]! }
  if ((m = line.match(/Connecting to ([^\s,]+),\s*(\d+)/))) return { kind: 'server', name: m[1]! }
  if (/Stopping server|Disconnecting from|Saving worlds/.test(line) && current) return null
  return undefined
}

export interface PresenceContext {
  phase: 'idle' | 'preparing' | 'running'
  appStart: number
  gameStart: number
  label: string
  where: Where | null
}

export function activityFor(c: PresenceContext): Activity {
  if (c.phase === 'idle') return { details: 'В лаунчере', state: 'В главном меню', timestamps: { start: c.appStart } }
  if (c.phase === 'preparing') return { details: 'Подготовка игры', state: c.label, timestamps: { start: c.gameStart } }
  const st = !c.where ? 'В главном меню игры' : c.where.kind === 'server' ? `На сервере ${c.where.name}` : `В мире «${c.where.name}»`
  return { details: `Играет: ${c.label}`, state: st, timestamps: { start: c.gameStart } }
}

export const labelFor = (inst: { name: string; loader?: string; mc?: string } | null): string =>
  inst ? `${inst.name} · ${inst.loader && inst.loader !== 'vanilla' ? inst.loader[0]!.toUpperCase() + inst.loader.slice(1) + ' ' : ''}${inst.mc ?? ''}`.trim() : 'Minecraft'
