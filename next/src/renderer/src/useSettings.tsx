import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { DEFAULT_SETTINGS, type Settings } from '@shared/ipc'
import { call } from './api'
import { applyAppearance } from './theme'

interface Ctx { settings: Settings; save(patch: Partial<Settings>): Promise<void>; preview(patch: Partial<Settings>): void }
const SettingsContext = createContext<Ctx | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  useEffect(() => { void call('settings:get').then(s => { setSettings(s); applyAppearance(s) }) }, [])
  const save = useCallback(async (patch: Partial<Settings>) => {
    const next = await call('settings:set', patch)
    setSettings(next); applyAppearance(next)
  }, [])
  // мгновенный предпросмотр без записи на диск (ползунки)
  const preview = useCallback((patch: Partial<Settings>) => setSettings(prev => { const next = { ...prev, ...patch }; applyAppearance(next); return next }), [])
  const value = useMemo(() => ({ settings, save, preview }), [settings, save, preview])
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings(): Ctx {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('SettingsProvider не найден')
  return ctx
}
