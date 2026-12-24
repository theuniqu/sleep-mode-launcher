import { useCallback, useEffect, useState } from 'react'
import type { AccountList, Skin } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'

export const STEVE_ID = 'preset:steve'

/** Скин активного профиля: выбранный у профиля, иначе общий, иначе стандартный Стив (src = undefined). */
export function useActiveSkin(): { skin: Skin | null; skins: Skin[]; accounts: AccountList; reload: () => Promise<void> } {
  const { settings } = useSettings()
  const [skins, setSkins] = useState<Skin[]>([])
  const [accounts, setAccounts] = useState<AccountList>({ active: null, list: [] })
  const reload = useCallback(async () => {
    const [s, a] = await Promise.all([call('skins:list'), call('acc:list')])
    setSkins(s); setAccounts(a)
  }, [])
  useEffect(() => { void reload() }, [reload, settings.skinId])
  // вход через Microsoft или новый скин на лицензии: обновляем сразу, без перезахода на страницу
  useEffect(() => {
    const offs = [window.api.on('auth:done', r => { if (r.ok) void reload() }), window.api.on('acc:changed', () => void reload())]
    return () => offs.forEach(off => off())
  }, [reload])
  const active = accounts.list.find(a => a.id === accounts.active)
  const id = active?.skinId ?? settings.skinId
  const skin = id && id !== STEVE_ID ? skins.find(s => s.id === id) ?? null : null
  return { skin, skins, accounts, reload }
}
