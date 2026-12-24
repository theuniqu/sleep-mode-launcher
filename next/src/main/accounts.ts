// Аккаунты: офлайн и Microsoft. Сессии Minecraft кэшируются в памяти, refresh-токен хранится зашифрованным.
import crypto from 'node:crypto'
import type { Account, AccountList, AuthDone } from '@shared/ipc'
import * as store from './store'
import * as ms from './engine/msauth'
import type { AuthSession } from './engine/launch'
import { downloadSkin, fetchSkinByUuid, licenseSkinId, upsertLicenseSkin } from './engine/skins'
import { BUILTIN_MS_CLIENT_ID } from './msclient'

/** Свой Client ID игрока важнее встроенного. */
const msClientId = (): string => store.getSettings().msClientId || BUILTIN_MS_CLIENT_ID

const sessionCache = new Map<string, ms.McProfile>()

export const publicList = (): AccountList => ({ active: store.getSettings().activeAccount, list: store.accounts.read().map(({ refresh: _secret, ...a }): Account => a) })

export const NEED_LICENSE = 'Нужна лицензия Minecraft: войдите через Microsoft в аккаунт, где куплена игра. После этого можно играть и по нику'

/** Аккаунт с купленной игрой: такой профиль появляется только после ответа Minecraft Services, что лицензия есть. */
const licensed = (): store.StoredAccount | null => store.accounts.read().find(a => a.type === 'microsoft' && a.uuid && store.unseal(a.refresh)) ?? null

export function addOffline(name: string): AccountList {
  if (!licensed()) throw new Error(NEED_LICENSE)
  const n = name.replace(/[^\w]/g, '').slice(0, 16)
  if (n.length < 3) throw new Error('Ник: от 3 до 16 символов (латиница, цифры, _)')
  const acc: store.StoredAccount = { id: crypto.randomUUID(), type: 'offline', name: n }
  store.accounts.write([...store.accounts.read(), acc])
  if (!store.getSettings().activeAccount) store.patchSettings({ activeAccount: acc.id })
  return publicList()
}

export function remove(id: string): AccountList {
  store.accounts.write(store.accounts.read().filter(a => a.id !== id))
  sessionCache.delete(id)
  if (store.getSettings().activeAccount === id) store.patchSettings({ activeAccount: store.accounts.read()[0]?.id ?? null })
  return publicList()
}

export function setActive(id: string): AccountList { store.patchSettings({ activeAccount: id }); return publicList() }
export function setSkin(accountId: string, skinId: string | null): AccountList {
  store.accounts.write(store.accounts.read().map(a => (a.id === accountId ? { ...a, skinId } : a)))
  return publicList()
}

/** Сессия Minecraft для запуска: для Microsoft-аккаунта обновляется по refresh-токену, для офлайн — null. */
export async function resolveAuth(acc: store.StoredAccount | null): Promise<AuthSession | null> {
  if (!acc || acc.type !== 'microsoft') return null
  const cached = sessionCache.get(acc.id)
  if (cached && cached.expiresAt > Date.now()) return cached
  const clientId = msClientId()
  if (!clientId) throw new Error('Не указан Client ID для входа через Microsoft')
  const refreshToken = store.unseal(acc.refresh)
  if (!refreshToken) throw new Error('Сессия истекла, войдите в аккаунт заново')
  const t = await ms.refresh(clientId, refreshToken)
  const mc = await ms.minecraftLogin(t.access_token)
  if (t.refresh_token) store.accounts.write(store.accounts.read().map(a => (a.id === acc.id ? { ...a, refresh: store.seal(t.refresh_token) } : a)))
  sessionCache.set(acc.id, mc)
  return mc
}

/** Допуск к запуску. Игра по нику требует лицензии: она перепроверяется на серверах Minecraft,
 *  и только без интернета хватает прошлого входа. Любой отказ сервера запуск останавливает. */
export async function authForLaunch(acc: store.StoredAccount | null): Promise<AuthSession | null> {
  if (acc?.type === 'microsoft') return resolveAuth(acc)
  const owner = licensed()
  if (!acc || !owner) throw new Error(NEED_LICENSE)
  try { await resolveAuth(owner) } catch (e) {
    if (!(e instanceof TypeError)) throw new Error(`Не удалось подтвердить лицензию (${owner.name}): ${(e as Error).message}`) // TypeError у fetch — нет связи
  }
  return null
}

/** Скин с лицензии → список скинов лаунчера. Сбой со скином входу не мешает. */
async function saveLicenseSkin(mc: ms.McProfile): Promise<string | null> {
  if (!mc.skin) return null
  try {
    const data = await downloadSkin(mc.skin)
    store.skins.write(upsertLicenseSkin(store.skins.read(), mc.uuid, mc.name, { data, slim: mc.slim }))
    return licenseSkinId(mc.uuid)
  } catch { return null }
}

/** Скин могли сменить на minecraft.net: при запуске лаунчера обновляем его у активного аккаунта. true — картинка изменилась. */
export async function syncLicenseSkin(): Promise<boolean> {
  const acc = store.accounts.read().find(a => a.id === store.getSettings().activeAccount)
  if (acc?.type !== 'microsoft' || !acc.uuid || acc.skinId !== licenseSkinId(acc.uuid)) return false
  try {
    const fresh = await fetchSkinByUuid(acc.uuid)
    const old = store.skins.read().find(s => s.id === acc.skinId)
    if (old && old.data === fresh.data && old.slim === fresh.slim) return false
    store.skins.write(upsertLicenseSkin(store.skins.read(), acc.uuid, acc.name, fresh))
    return true
  } catch { return false }
}

let loginAbort: AbortController | null = null

/** Запускает вход: открывает страницу входа Microsoft в браузере, итог приходит событием auth:done. */
export async function startLogin(openUrl: (url: string) => void, done: (r: AuthDone) => void): Promise<{ url: string }> {
  const clientId = msClientId()
  if (!clientId) throw new Error('Сначала укажите Client ID приложения Azure (Настройки → Профили)')
  loginAbort?.abort()
  const abort = (loginAbort = new AbortController())
  const pkce = ms.makePkce()
  const loop = await ms.listenForCode(pkce.state, abort.signal)
  const url = ms.authUrl(clientId, loop.redirect, pkce)
  openUrl(url)
  void (async () => {
    try {
      const code = await loop.wait
      const t = await ms.exchangeCode(clientId, code, loop.redirect, pkce.verifier)
      const mc = await ms.minecraftLogin(t.access_token)
      const skinId = await saveLicenseSkin(mc)
      const acc: store.StoredAccount = { id: crypto.randomUUID(), type: 'microsoft', name: mc.name, uuid: mc.uuid, skinId, refresh: store.seal(t.refresh_token) }
      store.accounts.write([...store.accounts.read().filter(x => x.uuid !== mc.uuid), acc])
      sessionCache.set(acc.id, mc)
      store.patchSettings({ activeAccount: acc.id })
      done({ ok: true, ...publicList() })
    } catch (e) { done({ ok: false, error: abort.signal.aborted ? 'Отменено' : (e as Error).message }) }
  })()
  return { url }
}
export function cancelLogin(): boolean { loginAbort?.abort(); return true }
