import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Instance, ShotEntry } from '@shared/ipc'
import { call } from '../api'

const fmtDate = (t: number) => new Date(t).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const fmtSize = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`)
const keyOf = (s: ShotEntry) => `${s.instanceId}/${s.file}`

/** Превью подгружается, когда карточка попадает в видимую область. */
function Thumb({ shot }: { shot: ShotEntry }) {
  const ref = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let dead = false
    const io = new IntersectionObserver(es => {
      if (!es.some(e => e.isIntersecting)) return
      io.disconnect()
      void call('shots:thumb', shot.instanceId, shot.file).then(u => { if (!dead && u) setUrl(u) })
    }, { rootMargin: '200px' })
    io.observe(el)
    return () => { dead = true; io.disconnect() }
  }, [shot.instanceId, shot.file])
  return <div ref={ref} className="img" style={url ? { backgroundImage: `url("${url}")` } : undefined} />
}

/** Галерея скриншотов всех сборок с фильтром и просмотром во весь экран. */
export function Shots({ only }: { only?: string } = {}) {
  const [shots, setShots] = useState<ShotEntry[] | null>(null)
  const [instances, setInstances] = useState<Instance[]>([])
  const [filter, setFilter] = useState(only ?? '')
  const [open, setOpen] = useState<number | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => { setShots(await call('shots:list')) }, [])
  useEffect(() => { void load(); void call('inst:list').then(setInstances) }, [load])

  const nameOf = useCallback((id: string) => instances.find(i => i.id === id)?.name ?? (id === 'default' ? 'Быстрый запуск' : 'Удалённая сборка'), [instances])
  const visible = useMemo(() => (shots ?? []).filter(s => !filter || s.instanceId === filter), [shots, filter])
  const current = open !== null ? visible[open] : undefined

  useEffect(() => {
    if (!current) { setSrc(null); return }
    let dead = false
    setSrc(null)
    void call('shots:full', current.instanceId, current.file).then(r => { if (dead) return; if (r.ok) setSrc(r.src); else setError(r.error) })
    return () => { dead = true }
  }, [current])

  const step = useCallback((d: number) => setOpen(i => (i === null || !visible.length ? i : (i + d + visible.length) % visible.length)), [visible.length])
  useEffect(() => {
    if (open === null) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, step])

  const remove = async () => {
    if (!current) return
    if (!window.confirm('Удалить скриншот? Файл будет удалён без возможности восстановления.')) return
    const r = await call('shots:delete', current.instanceId, current.file)
    if (!r.ok) return setError(r.error)
    setShots(l => (l ?? []).filter(s => keyOf(s) !== keyOf(current)))
    setOpen(visible.length > 1 ? Math.min(open ?? 0, visible.length - 2) : null)
  }

  const used = new Set((shots ?? []).map(s => s.instanceId))
  return (
    <>
      <div className="page-head" style={only ? { display: 'none' } : undefined}>
        <h2 className="title">Скриншоты</h2>
        <div className="head-tools" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <span className="muted">{visible.length} скриншотов</span>
          <select className="dd" value={filter} onChange={e => { setFilter(e.target.value); setOpen(null) }}>
            <option value="">Все сборки</option>
            {[...used].map(id => <option key={id} value={id}>{nameOf(id)}</option>)}
          </select>
          <button className="btn" onClick={() => void load()}>Обновить</button>
        </div>
      </div>
      {error && <div className="muted" style={{ color: '#ff8a82' }}>{error}</div>}
      <div className="shots">
        {shots && visible.length === 0 && <div className="empty glass" style={{ gridColumn: '1/-1' }}><b>Скриншотов пока нет</b>Нажмите F2 в игре — снимки появятся здесь</div>}
        {visible.map((s, k) => (
          <div key={keyOf(s)} className="shot glass" onClick={() => setOpen(k)}>
            <Thumb shot={s} />
            <div className="cap"><span>{fmtDate(s.time)}</span><span>{nameOf(s.instanceId)}</span></div>
          </div>
        ))}
      </div>
      {current && (
        <div className="lightbox" onClick={e => { if (e.target === e.currentTarget) setOpen(null) }}>
          {src ? <img src={src} alt="" /> : <span style={{ color: '#fff' }}>Загрузка…</span>}
          <div className="bar2">
            <span>{fmtDate(current.time)} · {nameOf(current.instanceId)} · {fmtSize(current.size)}</span>
            <button className="btn sm" onClick={() => void call('shots:reveal', current.instanceId, current.file)}>В папке</button>
            <button className="btn sm" onClick={() => void remove()}>Удалить</button>
            <button className="btn sm" onClick={() => setOpen(null)}>Закрыть</button>
          </div>
          {visible.length > 1 && <>
            <button className="nav" style={{ left: 24 }} onClick={() => step(-1)}>‹</button>
            <button className="nav" style={{ right: 24 }} onClick={() => step(1)}>›</button>
          </>}
        </div>
      )}
    </>
  )
}
