// Вход через Microsoft (device code flow) → Xbox Live → XSTS → Minecraft Services.
// Нужен свой Client ID приложения Azure (бесплатно, публичный клиент), а Mojang должна одобрить это приложение для Minecraft API.
import { UA } from './net'

const TENANT = 'https://login.microsoftonline.com/consumers/oauth2/v2.0'
const SCOPE = 'XboxLive.signin offline_access'

interface Reply<T = Record<string, unknown>> { status: number; json: T }

async function form(url: string, params: Record<string, string>): Promise<Reply> {
  const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) })
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}
async function jsonPost(url: string, body: unknown): Promise<Reply> {
  const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}

const FRIENDLY: Record<string, string> = {
  '700016': 'Microsoft не нашёл приложение с таким Client ID. Проверьте, что скопировали «Application (client) ID» (а не Object ID) именно из вашего приложения.',
  '70002': 'Приложение не настроено как публичный клиент: в Azure откройте Authentication и включите «Allow public client flows».',
  '70011': 'Не хватает прав у приложения: убедитесь, что для приложения разрешён доступ «XboxLive.signin».',
  '90002': 'Microsoft не распознал арендатора приложения. Выберите тип учётных записей «Personal Microsoft accounts».',
  '700025': 'Приложение создано как конфиденциальное. Включите «Allow public client flows» в разделе Authentication.',
  '50059': 'Не удалось определить арендатора. Для приложения нужен тип учётных записей «Personal Microsoft accounts».'
}

/** Понятные сообщения для частых ошибок Azure (код AADSTS). */
export function friendly(msg: unknown): string {
  const code = /AADSTS(\d+)/.exec(String(msg))?.[1]
  return (code && FRIENDLY[code]) || String(msg).split(/\r?\n/)[0]!.slice(0, 220)
}

export interface DeviceCode { deviceCode: string; userCode: string; url: string; expiresIn: number; interval: number }
export interface MsToken { access_token: string; refresh_token: string }
export interface McProfile { accessToken: string; expiresAt: number; uuid: string; name: string; skin: string | null }

export async function startDeviceCode(clientId: string): Promise<DeviceCode> {
  const r = await form(`${TENANT}/devicecode`, { client_id: clientId, scope: SCOPE })
  const j = r.json as { device_code?: string; user_code: string; verification_uri: string; expires_in: number; interval?: number; error?: string; error_description?: string }
  if (!j.device_code) throw new Error(friendly(j.error_description ?? j.error ?? 'Не удалось начать вход: проверьте Client ID'))
  return { deviceCode: j.device_code, userCode: j.user_code, url: j.verification_uri, expiresIn: j.expires_in, interval: j.interval ?? 5 }
}

export async function pollDeviceCode(clientId: string, dc: DeviceCode, signal?: AbortSignal): Promise<MsToken> {
  const end = Date.now() + dc.expiresIn * 1000
  while (Date.now() < end) {
    if (signal?.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' })
    await new Promise(r => setTimeout(r, dc.interval * 1000))
    const r = await form(`${TENANT}/token`, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: dc.deviceCode })
    const j = r.json as { access_token?: string; refresh_token?: string; error?: string; error_description?: string }
    if (j.access_token) return j as MsToken
    if (j.error && j.error !== 'authorization_pending' && j.error !== 'slow_down') throw new Error(friendly(j.error_description ?? j.error))
  }
  throw new Error('Время входа истекло')
}

export async function refresh(clientId: string, refreshToken: string): Promise<MsToken> {
  const r = await form(`${TENANT}/token`, { grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken, scope: SCOPE })
  const j = r.json as Partial<MsToken>
  if (!j.access_token) throw new Error('Сессия истекла, войдите заново')
  return j as MsToken
}

/** access_token Microsoft → профиль Minecraft. */
export async function minecraftLogin(msAccess: string): Promise<McProfile> {
  const xbl = await jsonPost('https://user.auth.xboxlive.com/user/authenticate', { Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: 'd=' + msAccess }, RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT' })
  const xblJson = xbl.json as { Token?: string; DisplayClaims?: { xui: { uhs: string }[] } }
  if (!xblJson.Token) throw new Error('Xbox Live отклонил вход')
  const xsts = await jsonPost('https://xsts.auth.xboxlive.com/xsts/authorize', { Properties: { SandboxId: 'RETAIL', UserTokens: [xblJson.Token] }, RelyingParty: 'rp://api.minecraftservices.com/', TokenType: 'JWT' })
  const xstsJson = xsts.json as { Token?: string; XErr?: number }
  if (!xstsJson.Token) {
    const code = xstsJson.XErr
    throw new Error(code === 2148916233 ? 'У этой учётной записи Microsoft нет профиля Xbox' : code === 2148916238 ? 'Детская учётная запись: нужно добавить её в семью' : `XSTS: ошибка ${code}`)
  }
  const uhs = xblJson.DisplayClaims?.xui[0]?.uhs
  const mc = await jsonPost('https://api.minecraftservices.com/authentication/login_with_xbox', { identityToken: `XBL3.0 x=${uhs};${xstsJson.Token}` })
  const mcJson = mc.json as { access_token?: string; expires_in: number }
  if (!mcJson.access_token) throw new Error(mc.status === 403 ? 'Mojang не одобрила это приложение Azure для Minecraft API (нужна заявка Mojang)' : 'Minecraft: вход отклонён')
  const pr = await fetch('https://api.minecraftservices.com/minecraft/profile', { headers: { Authorization: 'Bearer ' + mcJson.access_token, 'User-Agent': UA } })
  if (pr.status === 404) throw new Error('На этой учётной записи нет Minecraft Java Edition')
  const p = (await pr.json()) as { id: string; name: string; skins?: { state: string; url: string }[] }
  return { accessToken: mcJson.access_token, expiresAt: Date.now() + (mcJson.expires_in - 60) * 1000, uuid: p.id, name: p.name, skin: p.skins?.find(s => s.state === 'ACTIVE')?.url ?? null }
}
