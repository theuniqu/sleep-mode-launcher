import { useEffect, useState } from 'react'
import type { BundledStatus } from '@shared/ipc'
import { call } from '../api'

const INFO = {
  borya: { title: 'Боря — друг в игре', hint: 'Чёрный кот-компаньон: живёт рядом, помогает в шахте, на ферме и в бою, учится у вас. Нужен Fabric API, он поставится сам.' },
  modswitch: { title: 'Выключатели модов в игре', hint: 'Кнопка «Моды: вкл/выкл» в настройках игры: моды выключаются и включаются сразу, без перезахода. Моды с блоками, мобами и генерацией мира так не выключаются. Нужен Fabric API, он поставится сам.' }
} as const

/** Наш мод, который лежит внутри лаунчера: ставится и убирается одной кнопкой. */
export function BundledModCard({ kind, instId, modCount, onChanged }: { kind: keyof typeof INFO; instId: string; modCount: number | undefined; onChanged: () => void }) {
  const [st, setSt] = useState<BundledStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void call(`${kind}:status`, instId).then(r => { if (r.ok) setSt(r.status) }) }, [kind, instId, modCount])
  if (!st) return null
  const toggle = async () => {
    setBusy(true); setError('')
    const r = await call(st.installed ? `${kind}:remove` : `${kind}:install`, instId)
    setBusy(false)
    if (r.ok) { setSt(r.status); onChanged() } else setError(r.error)
  }
  const { title, hint } = INFO[kind]
  return (
    <div className="panel glass" style={{ padding: 14, display: 'flex', alignItems: 'center', gap: 14 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b>{title}</b>{st.installed && <span className="scan-badge ok">установлен</span>}</div>
        <span className="hint" style={{ display: 'block', marginTop: 4 }}>{st.supported ? hint : `Для этой сборки недоступен. ${st.reason}`}</span>
        {error && <span className="muted" style={{ color: '#ff8a82' }}>{error}</span>}
      </div>
      <button className={`btn ${st.installed ? '' : 'primary'}`} disabled={busy || (!st.supported && !st.installed)} onClick={() => void toggle()}>{busy ? 'Подождите…' : st.installed ? 'Удалить' : 'Добавить в сборку'}</button>
    </div>
  )
}
