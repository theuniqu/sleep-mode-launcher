// Вход через Microsoft в один клик: кнопка открывает страницу Microsoft, дальше лаунчер всё делает сам.
import { useEffect, useState } from 'react'
import { call } from '../api'
import { useSettings } from '../useSettings'

export function MsLogo() {
  return <svg width="14" height="14" viewBox="0 0 21 21" aria-hidden="true"><path fill="#f25022" d="M0 0h10v10H0z" /><path fill="#7fba00" d="M11 0h10v10H11z" /><path fill="#00a4ef" d="M0 11h10v10H0z" /><path fill="#ffb900" d="M11 11h10v10H11z" /></svg>
}

/** compact — только значок (когда уже выбран офлайн-профиль). Без Client ID ведёт в настройки. */
export function MsLogin({ compact, onSettings }: { compact?: boolean; onSettings: () => void }) {
  const { settings } = useSettings()
  const [builtin, setBuiltin] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void call('app:info').then(i => setBuiltin(i.msBuiltin)) }, [])
  useEffect(() => window.api.on('auth:done', r => { setWaiting(false); setError(r.ok || r.error === 'Отменено' ? '' : r.error) }), [])
  const click = async () => {
    if (waiting) { await call('acc:msCancel'); setWaiting(false); return }
    if (!builtin && !settings.msClientId) return onSettings()
    setError('')
    const r = await call('acc:msLogin')
    if (r.ok) setWaiting(true); else setError(r.error)
  }
  const text = waiting ? 'Ждём вход… Отменить' : error ? 'Не вышло. Ещё раз' : 'Войти через Microsoft'
  return (
    <button className="btn ms-login" onClick={() => void click()} title={error || text} aria-label={text}>
      <MsLogo />{(!compact || waiting || error) && <span>{text}</span>}
    </button>
  )
}
