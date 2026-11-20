import { useCallback, useEffect, useRef, useState } from 'react'
import type { Instance, ModRow, ModUpdate, ProjectType, SearchHit, SearchSort } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'

const TABS: { id: ProjectType; title: string }[] = [{ id: 'mod', title: 'Моды' }, { id: 'shader', title: 'Шейдеры' }, { id: 'resourcepack', title: 'Текстуры' }]
const SORTS: { id: SearchSort; title: string }[] = [{ id: 'relevance', title: 'Релевантность' }, { id: 'downloads', title: 'Скачивания' }, { id: 'follows', title: 'Подписчики' }, { id: 'updated', title: 'Обновлённые' }, { id: 'newest', title: 'Новые' }]
const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} млн` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} тыс` : String(n))
const PAGE = 20

export function ModsPage() {
  const { settings } = useSettings()
  const [instances, setInstances] = useState<Instance[]>([])
  const [type, setType] = useState<ProjectType>('mod')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SearchSort>('relevance')
  const [forInstance, setForInstance] = useState(true)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [total, setTotal] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [installing, setInstalling] = useState<string | null>(null)
  const [installed, setInstalled] = useState<ModRow[]>([])
  const [updates, setUpdates] = useState<Record<string, ModUpdate>>({})
  const reqId = useRef(0)

  useEffect(() => { void call('inst:list').then(setInstances) }, [])
  const inst = instances.find(i => i.id === settings.selectedInstance) ?? null

  const run = useCallback(async (offset: number) => {
    const id = ++reqId.current
    setBusy(true); setError('')
    const r = await call('mods:search', { query, type, sort, offset, limit: PAGE, loader: forInstance ? inst?.loader : undefined, mc: forInstance ? inst?.mc : undefined })
    if (id !== reqId.current) return // устаревший ответ
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setTotal(r.total); setHits(prev => (offset ? [...prev, ...r.hits] : r.hits))
  }, [query, type, sort, forInstance, inst?.loader, inst?.mc])

  // поиск с небольшой задержкой при вводе
  useEffect(() => { const t = setTimeout(() => void run(0), 250); return () => clearTimeout(t) }, [run])

  const loadInstalled = useCallback(async () => {
    if (!inst) { setInstalled([]); return }
    const r = await call('mods:list', inst.id)
    if (r.ok) setInstalled(r.mods)
  }, [inst])
  useEffect(() => { setUpdates({}); void loadInstalled() }, [loadInstalled])

  const install = async (hit: SearchHit) => {
    if (!inst) return setError('Сначала выберите сборку на странице «Сборки»')
    setInstalling(hit.id); setError(''); setNotice('')
    const r = await call('mods:install', inst.id, hit.id, type)
    setInstalling(null)
    if (!r.ok) return setError(r.error)
    setNotice(`Установлено: ${r.files.join(', ')}`); void loadInstalled()
  }
  const toggle = async (m: ModRow) => { if (inst) { await call('mods:toggle', inst.id, m.file); void loadInstalled() } }
  const remove = async (m: ModRow) => { if (inst) { await call('mods:remove', inst.id, m.file); void loadInstalled() } }
  const checkUpdates = async () => {
    if (!inst) return
    const r = await call('mods:updates', inst.id)
    if (!r.ok) return setError(r.error)
    setUpdates(r.updates); setNotice(Object.keys(r.updates).length ? `Доступно обновлений: ${Object.keys(r.updates).length}` : 'Все моды актуальны')
  }
  const applyUpdate = async (m: ModRow) => {
    const u = updates[m.file]; if (!inst || !u) return
    const r = await call('mods:update', inst.id, m.file, u)
    if (!r.ok) return setError(r.error)
    setUpdates(({ [m.file]: _gone, ...rest }) => rest); void loadInstalled()
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'space-between' }}>
        <h2 className="title">Моды</h2>
        <div className="seg">{TABS.map(t => <button key={t.id} className={type === t.id ? 'on' : ''} onClick={() => setType(t.id)}>{t.title}</button>)}</div>
        <input className="field" placeholder="Поиск" value={query} onChange={e => setQuery(e.target.value)} style={{ width: 260 }} />
      </div>
      <div className="panel glass" style={{ display: 'flex', gap: 12, alignItems: 'center', padding: 14 }}>
        <select className="dd" value={sort} onChange={e => setSort(e.target.value as SearchSort)}>{SORTS.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select>
        <button className={`chip ${forInstance ? 'on' : ''}`} onClick={() => setForInstance(v => !v)} disabled={!inst}>Для выбранной сборки</button>
        <span className="muted">{inst ? `${inst.name} · ${inst.mc} · ${inst.loader}` : 'Сборка не выбрана'}</span>
      </div>
      {error && <div className="muted" style={{ color: '#ff8a82' }}>{error}</div>}
      {notice && <div className="muted">{notice}</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {hits.map(h => (
          <div key={h.id} className="proj" style={{ display: 'flex', gap: 14, padding: 14, alignItems: 'center' }}>
            {h.icon ? <img src={h.icon} alt="" width={56} height={56} style={{ borderRadius: 14 }} /> : <div style={{ width: 56, height: 56, borderRadius: 14, background: 'rgba(255,255,255,.08)' }} />}
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{h.title}</b> <span className="muted">от {h.author}</span>
              <div className="muted" style={{ fontSize: 13 }}>{h.description}</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>⬇ {fmt(h.downloads)} · ★ {fmt(h.follows)} · {h.categories.slice(0, 3).join(', ')}</div>
            </div>
            <button className="btn primary" onClick={() => void install(h)} disabled={installing !== null}>{installing === h.id ? 'Устанавливаю…' : 'Установить'}</button>
          </div>
        ))}
        {busy && <div className="muted">Загрузка…</div>}
        {!busy && hits.length === 0 && !error && <div className="empty"><b>Ничего не найдено</b><span>Попробуйте другой запрос или отключите фильтр сборки.</span></div>}
        {hits.length < total && !busy && <button className="btn" onClick={() => void run(hits.length)}>Показать ещё</button>}
      </div>
      {type === 'mod' && inst && (
        <>
          <div className="section-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span>Установлено в «{inst.name}» ({installed.length})</span>
            <button className="btn sm" onClick={() => void checkUpdates()}>Проверить обновления</button>
          </div>
          <div className="panel glass">
            {installed.length === 0 && <div className="row"><span className="muted">В сборке пока нет модов</span></div>}
            {installed.map(m => (
              <div key={m.file} className="row">
                <div><b>{m.info?.title ?? m.file}</b><span className="hint">{m.info ? `${m.info.version} · ` : ''}{m.file}</span></div>
                <div className="ctl" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {updates[m.file] && <button className="btn sm primary" onClick={() => void applyUpdate(m)}>Обновить до {updates[m.file]!.version}</button>}
                  <label className="switch"><input type="checkbox" checked={m.enabled} onChange={() => void toggle(m)} /><i /></label>
                  <button className="btn sm" onClick={() => void remove(m)}>Удалить</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}
