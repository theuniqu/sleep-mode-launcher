import { useEffect, useState } from 'react'
import { call } from '../api'
import { CHANGELOG, KIND_LABEL, kindOf, type ChangeKind, type ChangelogEntry } from '../changelog'
import type { PageId } from '../components/Sidebar'

const KINDS: ChangeKind[] = ['added', 'improved', 'fixed']
const SYMBOL: Record<ChangeKind, string> = { added: '+', improved: '↑', fixed: '✓' }
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })

function Column({ kind, items }: { kind: ChangeKind; items: string[] }) {
  if (!items.length) return null
  return (
    <div className={`ncol k-${kind}`}>
      <div className="ncol-h"><i>{SYMBOL[kind]}</i><b>{KIND_LABEL[kind]}</b><em>{items.length}</em></div>
      <ul>{items.map(t => <li key={t}>{t}</li>)}</ul>
    </div>
  )
}

function Release({ c, current, latest }: { c: ChangelogEntry; current: boolean; latest: boolean }) {
  const k = kindOf(c)
  return (
    <section className={`rel k-${k} ${latest ? 'latest' : ''}`}>
      <div className="rel-head">
        <div className="rel-ver">{c.version}</div>
        <div className="rel-meta">
          <span className="rel-date">{fmtDate(c.date)}</span>
          <span className="rel-chips">
            {KINDS.filter(x => c[x].length).map(x => <em key={x} className={`k-${x}`}><i>{SYMBOL[x]}</i>{c[x].length} {KIND_LABEL[x].toLowerCase()}</em>)}
            {current && <em className="cur">Установлена</em>}
            {latest && !current && <em className="new">Новая</em>}
          </span>
        </div>
      </div>
      <div className="rel-cols">{KINDS.map(x => <Column key={x} kind={x} items={c[x]} />)}</div>
    </section>
  )
}

/** «Что нового»: каждый выпуск — цветная карточка; новое, улучшения и исправления разведены по цветам. */
export function News({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const [version, setVersion] = useState('')
  useEffect(() => { void call('app:info').then(i => setVersion(i.version)) }, [])
  return (
    <>
      <div className="page-head">
        <div><h2 className="title">Что нового</h2><div className="muted" style={{ marginTop: 4 }}>История выпусков Sleep Mode Launcher{version ? ` · установлена ${version}` : ''}</div></div>
        <div className="head-tools"><button className="btn" onClick={() => onNavigate('settings')}>Проверить обновления</button></div>
      </div>
      <div className="legend2">{KINDS.map(x => <span key={x} className={`k-${x}`}><i>{SYMBOL[x]}</i>{KIND_LABEL[x]}</span>)}</div>
      {CHANGELOG.map((c, i) => <Release key={c.version} c={c} current={c.version === version} latest={i === 0} />)}
    </>
  )
}
