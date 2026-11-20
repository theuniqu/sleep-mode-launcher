import { useEffect, useState } from 'react'
import type { UpdateInfo } from '@shared/ipc'
import { call } from '../api'

type Phase = 'idle' | 'busy' | 'ready' | 'applying'
const mb = (n: number) => (n / 1048576).toFixed(n > 1e8 ? 0 : 1).replace('.', ',')
const firstNotes = (notes: string) => notes.split('\n').map(l => l.trim()).filter(l => /^[-•*]\s/.test(l)).map(l => l.replace(/^[-•*]\s+/, '')).slice(0, 2).join(' · ')

/**
 * Обновление в два шага: «Обновить» качает в фоне (с полосой и мегабайтами),
 * затем «Перезапустить и обновить» подменяет файлы и открывает лаунчер заново.
 */
export function UpdateBanner({ compact = false }: { compact?: boolean }) {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [prog, setProg] = useState({ got: 0, total: 0, pct: 0 })
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [upToDate, setUpToDate] = useState(false)

  const check = async () => {
    setChecking(true); setError(''); setUpToDate(false)
    const r = await call('upd:check')
    setChecking(false)
    if (!r.ok) return setError(r.error)
    if (r.info.available) setInfo(r.info); else { setInfo(null); setUpToDate(true) }
  }
  useEffect(() => { void check() }, [])
  useEffect(() => window.api.on('upd:progress', p => setProg(p)), [])

  const go = async () => {
    setError('')
    if (phase === 'ready') {
      setPhase('applying')
      const r = await call('upd:apply')
      if (!r.ok) { setPhase('idle'); setError(r.error) }
      return
    }
    setPhase('busy'); setProg({ got: 0, total: info?.size ?? 0, pct: 0 })
    const r = await call('upd:download')
    if (!r.ok) { setPhase('idle'); return setError('Не удалось скачать обновление: ' + r.error) }
    setPhase('ready')
  }

  const label = phase === 'busy' ? `${prog.pct}% · ${mb(prog.got)} из ${mb(prog.total)} МБ` : phase === 'ready' ? 'Перезапустить и обновить' : phase === 'applying' ? 'Устанавливаю…' : `Обновить до ${info?.version ?? ''}`
  if (!info) {
    return compact
      ? <div className="row"><div><b>Обновления лаунчера</b><span className="hint">{error || (upToDate ? 'Установлена последняя версия' : 'Проверка…')}</span></div><button className="btn" onClick={() => void check()} disabled={checking}>{checking ? 'Проверка…' : 'Проверить'}</button></div>
      : null
  }
  return (
    <div className="panel glass" style={{ display: 'flex', gap: 16, alignItems: 'center', borderColor: 'var(--accent)' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <b style={{ fontSize: 16 }}>Доступна новая версия {info.version}</b>
        <div className="muted" style={{ fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{error ? <span style={{ color: '#ff8a82' }}>{error}</span> : firstNotes(info.notes)}</div>
      </div>
      <button className="btn primary" onClick={() => void go()} disabled={phase === 'busy' || phase === 'applying'}
        style={phase === 'busy' ? { position: 'relative', overflow: 'hidden', background: 'var(--field-hi)', color: 'var(--text)' } : undefined}>
        {label}
        {phase === 'busy' && <span style={{ position: 'absolute', left: 0, bottom: 0, height: 4, width: `${prog.pct}%`, background: 'var(--accent)' }} />}
      </button>
    </div>
  )
}
