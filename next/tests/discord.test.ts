import { afterEach, describe, expect, it } from 'vitest'
import net from 'node:net'
import { DiscordRpc, OP, activityFor, labelFor, pack, trackWhere, unpack } from '../src/main/engine/discord'

const servers: net.Server[] = []
const rpcs: DiscordRpc[] = []
afterEach(() => { for (const r of rpcs.splice(0)) r.stop(); for (const s of servers.splice(0)) s.close() })

const until = async (cond: () => boolean, ms = 3000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 15)) } }

describe('протокол', () => {
  it('pack/unpack: кадры собираются из кусков потока', () => {
    const a = pack(OP.FRAME, { x: 1 }), b = pack(OP.PING, { y: 'я' })
    const all = Buffer.concat([a, b])
    const first = unpack(all.subarray(0, a.length + 5))
    expect(first.frames).toHaveLength(1); expect(first.frames[0]!.msg).toEqual({ x: 1 })
    const second = unpack(Buffer.concat([first.rest, all.subarray(a.length + 5)]))
    expect(second.frames[0]).toEqual({ op: OP.PING, msg: { y: 'я' } }); expect(second.rest.length).toBe(0)
  })
})

describe('клиент', () => {
  it('рукопожатие, READY, затем SET_ACTIVITY с нашим pid; ответ на PING', async () => {
    const prefix = `\\\\.\\pipe\\sml-test-${process.pid}-${Date.now()}-`
    const got: { op: number; msg: Record<string, unknown> | null }[] = []
    const server = net.createServer(c => {
      let buf: Buffer = Buffer.alloc(0)
      c.on('data', d => {
        const r = unpack(Buffer.concat([buf, d])); buf = r.rest
        for (const f of r.frames) {
          got.push(f)
          if (f.op === OP.HANDSHAKE) { c.write(pack(OP.FRAME, { evt: 'READY' })); c.write(pack(OP.PING, { n: 7 })) }
        }
      })
    })
    servers.push(server)
    await new Promise<void>(res => server.listen(prefix + '3', res)) // клиент перебирает 0…9 и находит канал №3
    const rpc = new DiscordRpc({ pipe: prefix, pid: 4242 }); rpcs.push(rpc)
    rpc.start('1573020277565292635')
    rpc.setActivity({ details: 'Играет', state: 'В мире «X»', timestamps: { start: 1 } })
    await until(() => got.some(f => f.msg?.['cmd'] === 'SET_ACTIVITY'))
    expect(got[0]).toMatchObject({ op: OP.HANDSHAKE, msg: { v: 1, client_id: '1573020277565292635' } })
    const set = got.find(f => f.msg?.['cmd'] === 'SET_ACTIVITY')!
    expect(set.msg).toMatchObject({ args: { pid: 4242, activity: { details: 'Играет', state: 'В мире «X»' } } })
    await until(() => got.some(f => f.op === OP.PONG)); expect(got.find(f => f.op === OP.PONG)!.msg).toEqual({ n: 7 })
    expect(rpc.connected).toBe(true)
    rpc.stop(); expect(rpc.connected).toBe(false)
  })
  it('неверный Application ID не подключается', () => {
    const rpc = new DiscordRpc({ pipe: '\\\\.\\pipe\\sml-none-' }); rpcs.push(rpc)
    rpc.start('abc'); expect(rpc.connected).toBe(false)
  })
})

describe('статус игрока', () => {
  it('по логу игры: мир, сервер, выход в меню; прочие строки не меняют', () => {
    expect(trackWhere('Preparing level "Мой мир"', null)).toEqual({ kind: 'world', name: 'Мой мир' })
    expect(trackWhere('Connecting to mc.example.com, 25565', null)).toEqual({ kind: 'server', name: 'mc.example.com' })
    expect(trackWhere('Stopping server', { kind: 'world', name: 'a' })).toBeNull()
    expect(trackWhere('Stopping server', null)).toBeUndefined()
    expect(trackWhere('Loading mods', null)).toBeUndefined()
  })
  it('activityFor по фазам, labelFor добавляет загрузчик', () => {
    const base = { appStart: 10, gameStart: 20, label: 'Мир · Fabric 1.21', where: null }
    expect(activityFor({ ...base, phase: 'idle' })).toEqual({ details: 'В лаунчере', state: 'В главном меню', timestamps: { start: 10 } })
    expect(activityFor({ ...base, phase: 'preparing' }).details).toBe('Подготовка игры')
    expect(activityFor({ ...base, phase: 'running', where: { kind: 'server', name: 's.io' } })).toEqual({ details: 'Играет: Мир · Fabric 1.21', state: 'На сервере s.io', timestamps: { start: 20 } })
    expect(labelFor({ name: 'Мир', loader: 'fabric', mc: '1.21' })).toBe('Мир · Fabric 1.21')
    expect(labelFor({ name: 'Мир', loader: 'vanilla', mc: '1.8.9' })).toBe('Мир · 1.8.9')
    expect(labelFor(null)).toBe('Minecraft')
  })
})
