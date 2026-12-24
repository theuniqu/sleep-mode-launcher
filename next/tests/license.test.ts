import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => h.dir }, safeStorage: { isEncryptionAvailable: () => false } }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const seal = (s: string) => 'raw:' + Buffer.from(s).toString('base64')
const MS = { id: 'm', type: 'microsoft', name: 'Owner', uuid: 'u1', refresh: seal('r') }
const NICK = { id: 'n', type: 'offline', name: 'Nick' }

/** Ответы Microsoft и Minecraft; profile — статус проверки лицензии. */
const net = (profile: number) => vi.fn(async (url: string) => {
  if (url.includes('/token')) return json({ access_token: 'a', refresh_token: 'r2' })
  if (url.includes('user.auth')) return json({ Token: 'x', DisplayClaims: { xui: [{ uhs: 'u' }] } })
  if (url.includes('xsts')) return json({ Token: 'y' })
  if (url.includes('login_with_xbox')) return json({ access_token: 'mc', expires_in: 86400 })
  return json(profile === 200 ? { id: 'u1', name: 'Owner' } : {}, profile)
})
const load = async (list: unknown[]) => {
  fs.writeFileSync(path.join(h.dir, 'accounts.json'), JSON.stringify(list))
  vi.resetModules()
  return import('../src/main/accounts')
}
beforeEach(() => { h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-')) })
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(h.dir, { recursive: true, force: true }) })

describe('игра по нику только с лицензией', () => {
  it('без входа с лицензией профиль по нику не создать', async () => {
    const a = await load([])
    expect(() => a.addOffline('Nick')).toThrow('Нужна лицензия')
  })
  it('старый профиль по нику, отсутствие профиля и подделка без токена не запускаются', async () => {
    const f = net(200); vi.stubGlobal('fetch', f)
    for (const list of [[NICK], [], [NICK, { ...MS, refresh: undefined }]]) {
      const a = await load(list)
      await expect(a.authForLaunch((list[0] ?? null) as never)).rejects.toThrow('Нужна лицензия')
    }
    expect(f).not.toHaveBeenCalled()
  })
  it('с лицензией ник работает, лицензия проверяется на сервере', async () => {
    const f = net(200); vi.stubGlobal('fetch', f)
    const a = await load([MS, NICK])
    expect(a.addOffline('Nick2').list).toHaveLength(3)
    expect(await a.authForLaunch(NICK as never)).toBeNull()
    expect(f.mock.calls.some(c => c[0].includes('minecraft/profile'))).toBe(true)
  })
  it('сервер ответил, что игры на аккаунте нет, — запуск запрещён', async () => {
    vi.stubGlobal('fetch', net(404))
    const a = await load([MS, NICK])
    await expect(a.authForLaunch(NICK as never)).rejects.toThrow('нет Minecraft Java Edition')
  })
  it('без интернета хватает прошлого входа', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    const a = await load([MS, NICK])
    expect(await a.authForLaunch(NICK as never)).toBeNull()
  })
  it('вход лицензионным профилем отдаёт его сессию', async () => {
    vi.stubGlobal('fetch', net(200))
    const a = await load([MS])
    expect(await a.authForLaunch(MS as never)).toMatchObject({ name: 'Owner', accessToken: 'mc' })
  })
})
