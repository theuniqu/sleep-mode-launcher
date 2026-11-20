import { useEffect, useState } from 'react'
import { call } from '../api'
import { CHANGELOG } from '../changelog'
import type { PageId } from '../components/Sidebar'

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })

function Block({ title, items, cls }: { title: string; items: string[]; cls: string }) {
  if (!items.length) return null
  return (
    <div style={{ marginTop: 14 }}>
      <span className={`badge ${cls}`}>{title}</span>
      <div style={{ marginTop: 8 }}>
        {items.map(i => <div key={i} style={{ display: 'flex', gap: 10, margin: '6px 0', lineHeight: 1.45 }}><span className="muted">•</span><span>{i}</span></div>)}
      </div>
    </div>
  )
}

/** «Что нового»: журнал изменений лаунчера, установленная версия отмечена. */
export function News({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const [version, setVersion] = useState('')
  useEffect(() => { void call('app:info').then(i => setVersion(i.version)) }, [])
  return (
    <>
      <div className="page-head">
        <h2 className="title">Что нового</h2>
        <div className="head-tools" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {version && <span className="muted">Установлена версия {version}</span>}
          <button className="btn" onClick={() => onNavigate('settings')}>Проверить обновления</button>
        </div>
      </div>
      {CHANGELOG.map(c => (
        <div key={c.version} className="panel glass" style={{ padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <h3 style={{ fontSize: 22, letterSpacing: '-.4px', margin: 0 }}>Версия {c.version}</h3>
            {c.version === version && <span className="badge ok">Установлена</span>}
            <span className="muted" style={{ marginLeft: 'auto' }}>{fmtDate(c.date)}</span>
          </div>
          <Block title="Добавлено" items={c.added} cls="ok" />
          <Block title="Улучшено" items={c.improved} cls="" />
          <Block title="Исправлено" items={c.fixed} cls="warn" />
        </div>
      ))}
    </>
  )
}
