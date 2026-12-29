import { useEffect, useMemo, useState } from 'react'
import type { Instance, Loader, PlayState, VersionList } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import type { PageId } from '../components/Sidebar'
import { InstanceDialog } from '../components/InstanceDialog'
import { FriendCodeDialog } from '../components/Friends'
import { InstancePage } from './InstancePage'
import { LOADER_NAMES, ago, iconUrl } from '../instanceArt'

type Sort = 'recent' | 'name' | 'version' | 'played'
const FILTERS: { id: 'all' | 'fav' | Loader; title: string }[] = [{ id: 'all', title: 'Все' }, { id: 'fav', title: 'Избранные' }, { id: 'fabric', title: 'Fabric' }, { id: 'quilt', title: 'Quilt' }, { id: 'forge', title: 'Forge' }, { id: 'neoforge', title: 'NeoForge' }, { id: 'vanilla', title: 'Vanilla' }]
const SORTS: { id: Sort; title: string }[] = [{ id: 'recent', title: 'Недавние' }, { id: 'name', title: 'По названию' }, { id: 'version', title: 'По версии' }, { id: 'played', title: 'По времени игры' }]
const STATUS: Record<PlayState['state'], [string, string]> = { install: ['gray', 'Не установлена'], play: ['ok', 'Готова'], update: ['warn', 'Доступно обновление'] }

const statusKey = (i: Instance) => `${i.loader}|${i.mc}|${i.loaderVersion ?? ''}`

export function Library({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { settings, save } = useSettings()
  const [list, setList] = useState<Instance[]>([])
  const [versions, setVersions] = useState<VersionList | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [friendCode, setFriendCode] = useState(false)
  const [notice, setNotice] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all')
  const [sort, setSort] = useState<Sort>('recent')
  const [error, setError] = useState('')
  const [importing, setImporting] = useState<string | null>(null)
  const [statuses, setStatuses] = useState<Record<string, PlayState>>({})

  useEffect(() => {
    void call('inst:list').then(setList)
    void call('versions:list').then(r => { if (r.ok) setVersions(r) })
  }, [])
  // Состояние установки каждой сборки (одинаковые версии запрашиваются один раз)
  useEffect(() => {
    let dead = false
    const keys = new Map(list.map(i => [statusKey(i), i]))
    void Promise.all([...keys].map(async ([k, i]) => [k, await call('game:status', { versionId: i.mc, loader: i.loader, loaderVersion: i.loaderVersion })] as const)).then(rows => { if (!dead) setStatuses(Object.fromEntries(rows)) })
    return () => { dead = true }
  }, [list])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    const cmp: Record<Sort, (a: Instance, b: Instance) => number> = {
      recent: (a, b) => (b.lastPlayed ?? b.created) - (a.lastPlayed ?? a.created),
      name: (a, b) => a.name.localeCompare(b.name),
      version: (a, b) => b.mc.localeCompare(a.mc, undefined, { numeric: true }),
      played: (a, b) => b.playedMs - a.playedMs
    }
    return list.filter(i => (!t || `${i.name} ${i.mc} ${i.loader}`.toLowerCase().includes(t)) && (filter === 'all' || (filter === 'fav' ? i.favorite : i.loader === filter))).sort(cmp[sort])
  }, [list, q, filter, sort])

  const importPack = async () => {
    setError(''); setImporting('Выбор файла…')
    const off = window.api.on('packs:progress', p => setImporting(`${p.stage} · ${p.percent}%`))
    const r = await call('packs:import')
    off(); setImporting(null)
    if (!r.ok) { if (r.error !== 'Отменено') setError(r.error); return }
    setList(await call('inst:list'))
    if (r.failed.length) setError(`Сборка «${r.instance.name}» установлена, но не скачано файлов: ${r.failed.length}`)
    setOpenId(r.instance.id)
  }
  const toggleFav = async (i: Instance) => setList(await call('inst:save', { id: i.id, name: i.name, mc: i.mc, favorite: !i.favorite }))
  const play = async (i: Instance) => { await save({ selectedInstance: i.id, selectedVersion: i.mc, selectedLoader: i.loader }); onNavigate('home') }

  const open = list.find(i => i.id === openId)
  if (open) {
    return <InstancePage key={open.id} inst={open} onBack={() => setOpenId(null)} onNavigate={onNavigate}
      onChange={l => { setList(l); if (!l.some(i => i.id === open.id)) setOpenId(null) }} />
  }
  return (
    <>
      <div className="page-head">
        <h2 className="title">Сборки</h2>
        <div className="head-tools" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <input className="field" placeholder="Поиск" value={q} onChange={e => setQ(e.target.value)} style={{ width: 180 }} />
          <select className="dd" value={sort} onChange={e => setSort(e.target.value as Sort)}>{SORTS.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select>
          <button className="btn" onClick={() => void importPack()} disabled={importing !== null}>{importing ?? 'Импорт'}</button>
          <button className="btn" onClick={() => { setNotice(''); setFriendCode(true) }}>Код друга</button>
          <button className="btn primary" onClick={() => setCreating(true)}>+ Новая сборка</button>
        </div>
      </div>
      <div className="chips">{FILTERS.map(f => <button key={f.id} className={`chip ${filter === f.id ? 'on' : ''}`} onClick={() => setFilter(f.id)}>{f.title}</button>)}</div>
      {error && <div className="muted" style={{ color: '#ff8a82' }}>{error}</div>}
      {notice && <div className="muted">{notice}</div>}
      <div className="grid">
        {shown.map(i => {
          const st = statuses[statusKey(i)]
          const [cls, label] = st ? STATUS[st.state] : ['gray', '…']
          const sel = settings.selectedInstance === i.id
          return (
            <div key={i.id} className={`inst glass ${sel ? 'running' : ''}`} onClick={() => setOpenId(i.id)}>
              <button className={`fav ${i.favorite ? 'on' : ''}`} title={i.favorite ? 'Убрать из избранного' : 'В избранное'} onClick={e => { e.stopPropagation(); void toggleFav(i) }}>★</button>
              <div className="art"><b className="ver-big">{i.mc.split('.').slice(0, 2).join('.')}</b><img className="ico" src={iconUrl(i)} alt="" /></div>
              <div className="body">
                <div><b>{i.name}</b><span className="muted" style={{ fontSize: 12.5 }}>Minecraft {i.mc} · {ago(i.lastPlayed)}</span></div>
                <div className="tags"><span className="badge">{LOADER_NAMES[i.loader]}</span><span className={`badge ${cls}`}>{sel ? 'Выбрана' : label}</span></div>
                <div className="foot"><button className="btn sm primary" onClick={e => { e.stopPropagation(); void play(i) }}>Играть</button><button className="btn sm" onClick={e => { e.stopPropagation(); setOpenId(i.id) }}>Открыть</button></div>
              </div>
            </div>
          )
        })}
        <div className="inst glass add" onClick={() => setCreating(true)}><span style={{ fontSize: 28 }}>+</span><span>Новая сборка</span></div>
        {list.length > 0 && shown.length === 0 && <div className="empty glass" style={{ gridColumn: '1/-1' }}><b>Ничего не найдено</b>Измените запрос или фильтр</div>}
      </div>
      {friendCode && <FriendCodeDialog onClose={() => setFriendCode(false)} onDone={(_, note) => { setFriendCode(false); setNotice(note); void call('inst:list').then(setList) }} />}
      {creating && <InstanceDialog versions={versions} onClose={() => setCreating(false)} onCreated={l => { setList(l) }} />}
    </>
  )
}
