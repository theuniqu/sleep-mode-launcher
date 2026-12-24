import { afterEach, describe, expect, it } from 'vitest'
import { authUrl, listenForCode, makePkce, type Loopback } from '../src/main/engine/msauth'

const open: Loopback[] = []
afterEach(() => { for (const l of open.splice(0)) { l.wait.catch(() => undefined); l.close() } })

describe('вход Microsoft через браузер', () => {
  it('PKCE: challenge — SHA-256 от verifier, значения разные при каждом вызове', async () => {
    const a = makePkce(), b = makePkce()
    const { createHash } = await import('node:crypto')
    expect(a.challenge).toBe(createHash('sha256').update(a.verifier).digest('base64url'))
    expect(a.verifier).not.toBe(b.verifier); expect(a.state).not.toBe(b.state)
    expect(a.verifier.length).toBeGreaterThanOrEqual(43)
  })
  it('адрес страницы входа содержит клиента, возврат на localhost, PKCE и scope', () => {
    const p = makePkce()
    const u = new URL(authUrl('1111-2222', 'http://localhost:5555', p))
    expect(u.origin + u.pathname).toBe('https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize')
    expect(u.searchParams.get('client_id')).toBe('1111-2222'); expect(u.searchParams.get('redirect_uri')).toBe('http://localhost:5555')
    expect(u.searchParams.get('code_challenge')).toBe(p.challenge); expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('scope')).toContain('XboxLive.signin'); expect(u.searchParams.get('state')).toBe(p.state)
  })
  it('локальный приёмник: отдаёт код при верном state, чужой state игнорирует', async () => {
    const l = await listenForCode('ST'); open.push(l)
    const bad = await fetch(`${l.redirect}/?code=evil&state=WRONG`); expect(bad.status).toBe(400)
    const ok = await fetch(`${l.redirect}/?code=abc123&state=ST`); expect(ok.status).toBe(200); expect(await ok.text()).toContain('Вход выполнен')
    expect(await l.wait).toBe('abc123')
  })
  it('приёмник открыт только этому компьютеру', async () => {
    const os = await import('node:os'); const l = await listenForCode('ST'); open.push(l); const port = new URL(l.redirect).port
    const lan = Object.values(os.networkInterfaces()).flat().filter(i => i && !i.internal && i.family === 'IPv4').map(i => i!.address)
    for (const ip of lan) await expect(fetch(`http://${ip}:${port}/`, { signal: AbortSignal.timeout(1500) })).rejects.toThrow()
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(400)
  })
  it('ошибка от Microsoft превращается в понятное сообщение; отмена и таймаут завершают ожидание', async () => {
    const l = await listenForCode('S'); open.push(l)
    void fetch(`${l.redirect}/?error=access_denied&error_description=AADSTS700016%3A+not+found&state=S`)
    await expect(l.wait).rejects.toThrow('Client ID')
    const ac = new AbortController(); const l2 = await listenForCode('S', ac.signal); open.push(l2)
    ac.abort(); await expect(l2.wait).rejects.toMatchObject({ name: 'AbortError' })
    const l3 = await listenForCode('S', undefined, 50); open.push(l3)
    await expect(l3.wait).rejects.toThrow('истекло')
  })
})
