import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadSkin, fetchSkinByNick, fetchSkinByUuid, licenseSkinId, parseSkinPng, upsertLicenseSkin } from '../src/main/engine/skins'
import * as ms from '../src/main/engine/msauth'

afterEach(() => vi.unstubAllGlobals())

/** Минимальный PNG-заголовок нужного размера: сигнатура + IHDR (для проверки размеров достаточно 24 байт). */
function png(w: number, h: number, pad = 0): string {
  const b = Buffer.alloc(24 + pad)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20)
  return 'data:image/png;base64,' + b.toString('base64')
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('parseSkinPng', () => {
  it('принимает 64×64 и 64×32', () => {
    expect(parseSkinPng(png(64, 64))).toEqual({ width: 64, height: 64 })
    expect(parseSkinPng(png(64, 32))).toEqual({ width: 64, height: 32 })
  })
  it('отвергает чужие размеры, не-PNG и слишком большие файлы', () => {
    expect(() => parseSkinPng(png(128, 128))).toThrow('64×64')
    expect(() => parseSkinPng('data:image/png;base64,' + Buffer.from('not a png at all!!!!!!!!!').toString('base64'))).toThrow('Это не PNG')
    expect(() => parseSkinPng('data:image/jpeg;base64,AAAA')).toThrow('Нужен PNG')
    expect(() => parseSkinPng(png(64, 64, 400_000))).toThrow('до 300 КБ')
  })
})

describe('fetchSkinByNick', () => {
  it('проверяет ник до запроса в сеть', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f)
    await expect(fetchSkinByNick('ab')).rejects.toThrow('Ник: 3–16')
    await expect(fetchSkinByNick('bad nick!')).rejects.toThrow('Ник: 3–16')
    expect(f).not.toHaveBeenCalled()
  })
  it('идёт по цепочке Mojang и возвращает PNG с моделью рук', async () => {
    const skinPng = Buffer.from(png(64, 64).split(',')[1]!, 'base64')
    const textures = Buffer.from(JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc', metadata: { model: 'slim' } } } })).toString('base64')
    const seen: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      seen.push(url)
      if (url.includes('profile/lookup/name/Notch')) return json({ id: 'b50ad385829d3141a2167e7d7539ba7f' })
      if (url.includes('sessionserver.mojang.com/session/minecraft/profile/')) return json({ properties: [{ name: 'textures', value: textures }] })
      if (url.startsWith('https://textures.minecraft.net/texture/abc')) return new Response(skinPng)
      throw new Error('неожиданный запрос ' + url)
    }))
    const r = await fetchSkinByNick('Notch')
    expect(r).toMatchObject({ name: 'Notch', slim: true }); expect(r.data.startsWith('data:image/png;base64,')).toBe(true)
    expect(seen.at(-1)).toContain('https://') // http у textures.minecraft.net принудительно переводится в https
  })
  it('понятные ошибки: нет игрока, нет скина', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })))
    await expect(fetchSkinByNick('Nobody1')).rejects.toThrow('не найден')
  })
})

describe('скин с лицензии', () => {
  const U = 'b50ad385829d3141a2167e7d7539ba7f'
  it('качает только с сервера текстур Mojang, по https и только настоящий скин', async () => {
    const f = vi.fn(async (_url: string) => new Response(Buffer.from(png(64, 64).split(',')[1]!, 'base64'))); vi.stubGlobal('fetch', f)
    expect(await downloadSkin('http://textures.minecraft.net/texture/a')).toBe(png(64, 64))
    expect(f.mock.calls[0]![0]).toBe('https://textures.minecraft.net/texture/a')
    for (const bad of ['https://evil.example/a', 'https://textures.minecraft.net.evil.example/a', 'file:///c:/x']) await expect(downloadSkin(bad)).rejects.toThrow('адрес')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>'.repeat(10)))); await expect(downloadSkin('https://textures.minecraft.net/a')).rejects.toThrow('PNG')
    await expect(fetchSkinByUuid('../x')).rejects.toThrow('UUID')
  })
  it('на аккаунт одна запись: новый скин заменяет старый, чужие не трогаются', () => {
    const own = { id: 'мой', name: 'мой', data: 'd', slim: false }
    const a = upsertLicenseSkin([own], U, 'Notch', { data: '1', slim: false }); const b = upsertLicenseSkin(a, U, 'Notch', { data: '2', slim: true })
    expect(b).toEqual([own, { id: licenseSkinId(U), name: 'Notch', data: '2', slim: true }])
  })
})

describe('Microsoft: вход', () => {
  it('friendly переводит коды Azure на понятный язык', () => {
    expect(ms.friendly('AADSTS700016: Application not found')).toContain('Client ID')
    expect(ms.friendly('AADSTS70002 whatever')).toContain('Allow public client flows')
    expect(ms.friendly('просто ошибка\nвторая строка')).toBe('просто ошибка')
  })
  it('startDeviceCode: код для пользователя и адрес; без device_code — понятная ошибка', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ device_code: 'dc', user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/link', expires_in: 900, interval: 5 })))
    expect(await ms.startDeviceCode('cid')).toEqual({ deviceCode: 'dc', userCode: 'ABCD-EFGH', url: 'https://microsoft.com/link', expiresIn: 900, interval: 5 })
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'invalid_request', error_description: 'AADSTS700016: App not found' }, 400)))
    await expect(ms.startDeviceCode('bad')).rejects.toThrow('Client ID')
  })
  it('minecraftLogin проходит Xbox Live → XSTS → Minecraft и возвращает профиль со скином', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(url.split('/')[2]!)
      if (url.includes('user.auth.xboxlive.com')) return json({ Token: 'xbl', DisplayClaims: { xui: [{ uhs: 'uhs1' }] } })
      if (url.includes('xsts.auth.xboxlive.com')) return json({ Token: 'xsts' })
      if (url.includes('login_with_xbox')) { expect(JSON.parse(String(init?.body))).toEqual({ identityToken: 'XBL3.0 x=uhs1;xsts' }); return json({ access_token: 'mc-token', expires_in: 86400 }) }
      if (url.includes('minecraft/profile')) return json({ id: 'uuid1', name: 'Steve', skins: [{ state: 'INACTIVE', url: 'old' }, { state: 'ACTIVE', url: 'https://textures.minecraft.net/x', variant: 'SLIM' }] })
      throw new Error(url)
    }))
    const p = await ms.minecraftLogin('ms-access')
    expect(p).toMatchObject({ accessToken: 'mc-token', uuid: 'uuid1', name: 'Steve', skin: 'https://textures.minecraft.net/x', slim: true })
    expect(p.expiresAt).toBeGreaterThan(Date.now())
    expect(calls).toEqual(['user.auth.xboxlive.com', 'xsts.auth.xboxlive.com', 'api.minecraftservices.com', 'api.minecraftservices.com'])
  })
  it('понятные ошибки XSTS и отсутствия Minecraft', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('user.auth') ? json({ Token: 'xbl', DisplayClaims: { xui: [{ uhs: 'u' }] } }) : json({ XErr: 2148916233 }, 401)))
    await expect(ms.minecraftLogin('x')).rejects.toThrow('нет профиля Xbox')
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('user.auth')) return json({ Token: 'xbl', DisplayClaims: { xui: [{ uhs: 'u' }] } })
      if (url.includes('xsts')) return json({ Token: 'xsts' })
      if (url.includes('login_with_xbox')) return json({ access_token: 't', expires_in: 100 })
      return new Response('{}', { status: 404 })
    }))
    await expect(ms.minecraftLogin('x')).rejects.toThrow('нет Minecraft Java Edition')
  })
})

describe('старые скины 64×32', () => {
  it('слой шапки скрывается, только если в нём нет прозрачных пикселей', async () => {
    const { isOpaque } = await import('../src/renderer/src/skin/model')
    expect(isOpaque([0, 0, 0, 255, 9, 9, 9, 200])).toBe(true); expect(isOpaque([0, 0, 0, 255, 0, 0, 0, 0])).toBe(false)
  })
})
