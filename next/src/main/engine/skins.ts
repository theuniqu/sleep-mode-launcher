// Скины: проверка PNG и официальный скин лицензионного игрока по нику (Mojang → textures.minecraft.net).
import { UA } from './net'

export interface PngInfo { width: number; height: number }

/** Разбирает data:image/png;base64 и проверяет размеры (64×64 или 64×32, до ~300 КБ). */
export function parseSkinPng(dataUrl: string): PngInfo {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl))
  if (!m || m[1]!.length > 400_000) throw new Error('Нужен PNG-файл скина (до 300 КБ)')
  const b = Buffer.from(m[1]!, 'base64')
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) throw new Error('Это не PNG')
  const width = b.readUInt32BE(16)
  const height = b.readUInt32BE(20)
  if (width !== 64 || (height !== 64 && height !== 32)) throw new Error('Скин должен быть 64×64 или 64×32 пикселя')
  return { width, height }
}

const NICK_RE = /^\w{3,16}$/

async function getOrNull(url: string): Promise<Response | null> {
  const r = await fetch(url, { headers: { 'User-Agent': UA } })
  if (r.status === 404 || r.status === 204) return null
  if (!r.ok) throw new Error('Mojang вернул ' + r.status)
  return r
}

export interface FetchedSkin { name: string; slim: boolean; data: string }

export async function fetchSkinByNick(nick: string): Promise<FetchedSkin> {
  const name = String(nick).trim()
  if (!NICK_RE.test(name)) throw new Error('Ник: 3–16 символов, латиница, цифры, _')
  const pr = await getOrNull('https://api.minecraftservices.com/minecraft/profile/lookup/name/' + encodeURIComponent(name))
  if (!pr) throw new Error(`Игрок «${name}» не найден`)
  const id = ((await pr.json()) as { id: string }).id
  const sr = await getOrNull('https://sessionserver.mojang.com/session/minecraft/profile/' + id)
  if (!sr) throw new Error('Профиль игрока недоступен')
  const prop = ((await sr.json()) as { properties?: { name: string; value: string }[] }).properties?.find(p => p.name === 'textures')
  if (!prop) throw new Error('У игрока нет скина')
  const tex = (JSON.parse(Buffer.from(prop.value, 'base64').toString('utf8')) as { textures?: { SKIN?: { url: string; metadata?: { model?: string } } } }).textures ?? {}
  if (!tex.SKIN || !/^https?:\/\/textures\.minecraft\.net\//.test(tex.SKIN.url)) throw new Error('У игрока стандартный скин')
  const img = await fetch(tex.SKIN.url.replace(/^http:/, 'https:'))
  if (!img.ok) throw new Error('Не удалось скачать скин')
  const buf = Buffer.from(await img.arrayBuffer())
  if (buf.length > 300_000) throw new Error('Слишком большой файл')
  return { name, slim: tex.SKIN.metadata?.model === 'slim', data: 'data:image/png;base64,' + buf.toString('base64') }
}
