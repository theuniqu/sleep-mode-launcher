import { useCallback, useEffect, useState } from 'react'
import type { BoryaStatus, GfxProfile, Instance, Loader, LoaderVersionEntry, ModDep, ModRow, PlayState, ResEntry, ScanRow, SkinModStatus } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import type { PageId } from '../components/Sidebar'
import { InstanceTools } from '../components/InstanceTools'
import { Shots } from './Shots'
import { Range } from '../components/Range'
import { ICON_NAMES, LOADER_NAMES, ago, iconFor, iconUrl, playtime } from '../instanceArt'

type Tab = 'overview' | 'mods' | 'worlds' | 'resources' | 'settings' | 'shots'
const TABS: { id: Tab; title: string }[] = [{ id: 'overview', title: 'Обзор' }, { id: 'mods', title: 'Моды' }, { id: 'worlds', title: 'Миры' }, { id: 'resources', title: 'Ресурсы' }, { id: 'settings', title: 'Настройки' }, { id: 'shots', title: 'Скриншоты' }]
const GFX: { id: GfxProfile; title: string }[] = [{ id: 'low', title: 'Слабый ПК' }, { id: 'medium', title: 'Средний' }, { id: 'max', title: 'Максимум' }]
const fmtSize = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`)
const msg = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

interface Props { inst: Instance; onBack: () => void; onNavigate: (p: PageId) => void; onChange: (list: Instance[]) => void }

/** Страница сборки: обзор, моды, миры, ресурсы, настройки, скриншоты. */
export function InstancePage({ inst, onBack, onNavigate, onChange }: Props) {
  const { settings, save } = useSettings()
  const [tab, setTab] = useState<Tab>('overview')
  const selected = settings.selectedInstance === inst.id
  const play = async () => { await save({ selectedInstance: inst.id, selectedVersion: inst.mc, selectedLoader: inst.loader }); onNavigate('home') }
  return (
    <>
      <div className="i-head glass">
        <b className="ver-big">{inst.mc.split('.').slice(0, 2).join('.')}</b>
        <img className="ico" src={iconUrl(inst)} alt="" />
        <div className="grow">
          <button className="btn sm" style={{ marginBottom: 10 }} onClick={onBack}>← Сборки</button>
          <h1>{inst.name}</h1>
          <span className="muted">Minecraft {inst.mc} · {LOADER_NAMES[inst.loader]}{inst.loaderVersion ? ` ${inst.loaderVersion}` : ''}</span>
        </div>
        <button className="play" onClick={() => void play()}><span>{selected ? 'Играть' : 'Выбрать и играть'}</span></button>
      </div>
      <div className="tabs">{TABS.map(t => <button key={t.id} className={`tab ${tab === t.id ? 'on' : ''}`} onClick={() => setTab(t.id)}>{t.title}</button>)}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {tab === 'overview' && <Overview inst={inst} onChange={onChange} onBack={onBack} />}
        {tab === 'mods' && <Mods inst={inst} onCatalog={async () => { await save({ selectedInstance: inst.id }); onNavigate('mods') }} />}
        {tab === 'worlds' && <InstanceTools inst={inst} />}
        {tab === 'resources' && <Resources inst={inst} />}
        {tab === 'settings' && <InstSettings inst={inst} onChange={onChange} />}
        {tab === 'shots' && <Shots only={inst.id} />}
      </div>
    </>
  )
}

function Overview({ inst, onChange, onBack }: { inst: Instance; onChange: (l: Instance[]) => void; onBack: () => void }) {
  const [status, setStatus] = useState<PlayState | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { void call('game:status', { versionId: inst.mc, loader: inst.loader }).then(setStatus) }, [inst.mc, inst.loader])
  const remove = async () => {
    const files = window.confirm(`Удалить сборку «${inst.name}»?\n\nOK — вместе с её файлами (моды, миры, настройки). Это нельзя отменить.\nОтмена — вернуться.`)
    if (!files) return
    onChange(await call('inst:delete', inst.id, true)); onBack()
  }
  const dup = async () => { try { onChange(await call('inst:duplicate', inst.id)) ; setError('') } catch (e) { setError(msg(e)) } }
  const st = !status ? '…' : status.state === 'install' ? 'Не установлена' : status.state === 'update' ? 'Есть обновление' : 'Готова к игре'
  return (
    <>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
        <div className="stat glass"><label>Время в игре</label><b>{playtime(inst.playedMs)}</b></div>
        <div className="stat glass"><label>Последний запуск</label><b style={{ fontSize: 18 }}>{ago(inst.lastPlayed)}</b></div>
        <div className="stat glass"><label>Состояние</label><b style={{ fontSize: 18 }}>{st}</b></div>
        <div className="stat glass"><label>Создана</label><b style={{ fontSize: 18 }}>{new Date(inst.created).toLocaleDateString('ru-RU')}</b></div>
      </div>
      {inst.notes && <div className="panel glass" style={{ padding: 16 }}><span className="muted">{inst.notes}</span></div>}
      {error && <div className="muted" style={{ color: '#ff8a82' }}>{error}</div>}
      <div className="panel glass">
        <div className="row"><div><b>Папка сборки</b><span className="hint">Моды, миры, настройки и скриншоты на диске</span></div><button className="btn" onClick={() => void call('inst:openFolder', inst.id)}>Открыть папку</button></div>
        <div className="row"><div><b>Сделать копию</b><span className="hint">Вместе с модами, мирами и настройками (без логов и скриншотов)</span></div><button className="btn" onClick={() => void dup()}>Дублировать</button></div>
        <div className="row"><div><b>Удалить сборку</b><span className="hint">Вместе с файлами: моды, миры, настройки</span></div><button className="btn" style={{ color: '#ff8a82' }} onClick={() => void remove()}>Удалить</button></div>
      </div>
    </>
  )
}

function Mods({ inst, onCatalog }: { inst: Instance; onCatalog: () => void }) {
  const [mods, setMods] = useState<ModRow[] | null>(null)
  const [error, setError] = useState('')
  const [scan, setScan] = useState<Record<string, ScanRow> | null>(null)
  const [scanning, setScanning] = useState<{ done: number; total: number } | null>(null)
  const [deps, setDeps] = useState<Record<string, ModDep[]> | null>(null)
  const [skin, setSkin] = useState<SkinModStatus | null>(null)
  const [skinBusy, setSkinBusy] = useState(false)
  const [borya, setBorya] = useState<BoryaStatus | null>(null)
  const [boryaBusy, setBoryaBusy] = useState(false)
  useEffect(() => { void call('borya:status', inst.id).then(r => { if (r.ok) setBorya(r.status) }) }, [inst.id, mods?.length])
  const toggleBorya = async () => {
    if (!borya) return
    setBoryaBusy(true); setError('')
    const r = await call(borya.installed ? 'borya:remove' : 'borya:install', inst.id)
    setBoryaBusy(false)
    if (r.ok) { setBorya(r.status); void load() } else setError(r.error)
  }
  useEffect(() => { void call('skinmod:status', inst.id).then(r => { if (r.ok) setSkin(r.status) }) }, [inst.id, mods?.length])
  const toggleSkin = async () => {
    if (!skin) return
    setSkinBusy(true); setError('')
    const r = await call(skin.installed ? 'skinmod:remove' : 'skinmod:install', inst.id)
    setSkinBusy(false)
    if (r.ok) { setSkin(r.status); void load() } else setError(r.error)
  }
  const load = useCallback(async () => { const r = await call('mods:list', inst.id); if (r.ok) setMods(r.mods); else setError(r.error) }, [inst.id])
  useEffect(() => { void load() }, [load])
  useEffect(() => { void call('mods:deps', inst.id).then(r => { if (r.ok) setDeps(r.deps) }) }, [inst.id, mods?.length])
  const runScan = async () => {
    setError(''); setScanning({ done: 0, total: mods?.length ?? 0 })
    const off = window.api.on('mods:scanProgress', p => { if (p.instanceId === inst.id) setScanning({ done: p.done, total: p.total }) })
    const r = await call('mods:scan', inst.id)
    off(); setScanning(null)
    if (r.ok) setScan(Object.fromEntries(r.rows.map(x => [x.file, x]))); else setError(r.error)
  }
  const bad = scan ? Object.values(scan).filter(x => x.level !== 'ok') : []
  if (inst.loader === 'vanilla') return <div className="empty glass"><b>У этой сборки нет загрузчика модов</b>Выберите Fabric, Quilt, Forge или NeoForge на вкладке «Настройки»</div>
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span className="muted">{mods ? `Установлено: ${mods.length}` : 'Загрузка…'}</span><div style={{ display: 'flex', gap: 8 }}><button className="btn" disabled={!!scanning || !mods?.length} onClick={() => void runScan()}>{scanning ? `Проверка ${scanning.done}/${scanning.total}…` : 'Проверить на вирусы'}</button><button className="btn primary" onClick={onCatalog}>Каталог модов</button></div></div>
      {skin?.supported && (
        <div className="panel glass" style={{ padding: 14, display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b>Скины по сети</b>{skin.installed && <span className="scan-badge ok">включены</span>}</div>
            <span className="hint" style={{ display: 'block', marginTop: 4 }}>{skin.installed ? 'В игре виден ваш скин из лаунчера и скины других игроков.' : 'Мод CustomSkinLoader: ваш скин из лаунчера и скины других игроков в игре.'}</span>
            <span className="hint" style={{ display: 'block' }}>Чтобы друзья видели ваш скин, загрузите его на Ely.by под тем же ником.</span>
          </div>
          <button className={`btn ${skin.installed ? '' : 'primary'}`} disabled={skinBusy} onClick={() => void toggleSkin()}>{skinBusy ? 'Подождите…' : skin.installed ? 'Удалить' : 'Установить'}</button>
        </div>
      )}
      {borya && (
        <div className="panel glass" style={{ padding: 14, display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b>Боря — друг в игре</b>{borya.installed && <span className="scan-badge ok">установлен</span>}</div>
            <span className="hint" style={{ display: 'block', marginTop: 4 }}>{borya.supported ? 'Чёрный кот-компаньон: живёт рядом, помогает в шахте, на ферме и в бою, учится у вас. Нужен Fabric API, он поставится сам.' : `Для этой сборки недоступен. ${borya.reason}`}</span>
          </div>
          <button className={`btn ${borya.installed ? '' : 'primary'}`} disabled={boryaBusy || (!borya.supported && !borya.installed)} onClick={() => void toggleBorya()}>{boryaBusy ? 'Подождите…' : borya.installed ? 'Удалить' : 'Добавить в сборку'}</button>
        </div>
      )}
      {scan && <div className="panel glass" style={{ padding: 14 }}><b>{bad.length ? `Подозрительных модов: ${bad.length} из ${Object.keys(scan).length}` : `Проверено модов: ${Object.keys(scan).length}. Ничего подозрительного не найдено`}</b><span className="hint" style={{ display: 'block', marginTop: 4 }}>Это эвристика, а не антивирус: она ищет кражу токенов и паролей, майнеры и скрытую загрузку программ. Метка «проверьте» не значит, что мод вредный.</span></div>}
      {error && <div className="muted" style={{ color: '#ff8a82' }}>{error}</div>}
      <div className="panel glass">
        {mods?.length === 0 && <div className="row"><span className="muted">Модов пока нет. Откройте каталог и установите первые</span></div>}
        {mods?.map(m => (
          <div key={m.file} className="row">
            <div style={{ minWidth: 0 }}><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ opacity: m.enabled ? 1 : .5 }}>{m.info?.title ?? m.file}</b>{scan?.[m.file] && scan[m.file]!.level !== 'ok' && <span className={`scan-badge ${scan[m.file]!.level}`}>{scan[m.file]!.level === 'danger' ? 'опасно' : 'проверьте'}</span>}</div><span className="hint">{m.info ? `${m.info.version} · ` : ''}{fmtSize(m.size)}{m.enabled ? '' : ' · отключён'}</span>
              {scan?.[m.file] && scan[m.file]!.level !== 'ok' && <span className="scan-why">{scan[m.file]!.reasons.join('; ')}</span>}
              {deps?.[m.file] && <div className="dep-list">{deps[m.file]!.map(d => <em key={d.projectId} className={d.installed ? '' : 'miss'} title={d.installed ? 'Установлен' : 'Не установлен: мод может не запуститься'}>{d.installed ? '✓' : '✗'} нужен {d.title}</em>)}</div>}</div>
            <div className="ctl" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label className="switch"><input type="checkbox" checked={m.enabled} onChange={async () => { await call('mods:toggle', inst.id, m.file); void load() }} /><i /></label>
              <button className="btn sm" onClick={async () => { if (window.confirm(`Удалить «${m.info?.title ?? m.file}»?`)) { await call('mods:remove', inst.id, m.file); void load() } }}>Удалить</button>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

function Resources({ inst }: { inst: Instance }) {
  const [res, setRes] = useState<{ shader: ResEntry[]; resourcepack: ResEntry[] } | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => { const r = await call('res:list', inst.id); if (r.ok) setRes(r); else setError(r.error) }, [inst.id])
  useEffect(() => { void load() }, [load])
  const block = (title: string, kind: 'shader' | 'resourcepack', list: ResEntry[]) => (
    <>
      <div className="section-title">{title}</div>
      <div className="panel glass">
        {list.length === 0 && <div className="row"><span className="muted">Пусто. Устанавливайте через «Моды» → вкладки «Шейдеры» и «Текстуры»</span></div>}
        {list.map(f => (
          <div key={f.file} className="row"><div style={{ minWidth: 0 }}><b>{f.file}</b><span className="hint">{f.dir ? 'папка' : fmtSize(f.size)}</span></div>
            <button className="btn sm" onClick={async () => { if (window.confirm(`Удалить «${f.file}»?`)) { await call('res:remove', inst.id, kind, f.file); void load() } }}>Удалить</button></div>
        ))}
      </div>
    </>
  )
  return <>{error && <div className="muted" style={{ color: '#ff8a82' }}>{error}</div>}{block('Шейдеры', 'shader', res?.shader ?? [])}{block('Текстуры', 'resourcepack', res?.resourcepack ?? [])}</>
}

function InstSettings({ inst, onChange }: { inst: Instance; onChange: (l: Instance[]) => void }) {
  const [d, setD] = useState({ name: inst.name, notes: inst.notes ?? '', icon: inst.icon ?? 'cube', favorite: Boolean(inst.favorite), loader: inst.loader, loaderVersion: inst.loaderVersion ?? '', ramMb: inst.ramMb ?? 0, javaPath: inst.javaPath ?? '', jvmArgs: inst.jvmArgs ?? '' })
  const [lv, setLv] = useState<LoaderVersionEntry[]>([])
  const [status, setStatus] = useState<{ text: string; err: boolean } | null>(null)
  const [rec, setRec] = useState<{ profile: GfxProfile; ramGb: number; cores: number } | null>(null)
  const [gfx, setGfx] = useState<GfxProfile | undefined>(inst.gfx)
  useEffect(() => { void call('gfx:recommend').then(setRec) }, [])
  useEffect(() => {
    if (d.loader === 'vanilla') { setLv([]); return }
    let dead = false
    void call('loader:versions', d.loader, inst.mc).then(r => { if (!dead) setLv(r.ok ? r.versions : []) })
    return () => { dead = true }
  }, [d.loader, inst.mc])
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD(p => ({ ...p, [k]: v }))
  const submit = async () => {
    try {
      onChange(await call('inst:save', { id: inst.id, name: d.name, mc: inst.mc, notes: d.notes, icon: d.icon, favorite: d.favorite, loader: d.loader, loaderVersion: d.loader === inst.loader ? d.loaderVersion || undefined : undefined, ramMb: d.ramMb || undefined, javaPath: d.javaPath.trim() || undefined, jvmArgs: d.jvmArgs.trim() || undefined }))
      setStatus({ text: 'Сохранено', err: false })
    } catch (e) { setStatus({ text: msg(e), err: true }) }
  }
  const applyGfx = async (p: GfxProfile) => {
    const r = await call('gfx:apply', inst.id, p)
    if (!r.ok) return setStatus({ text: r.error, err: true })
    setGfx(p); onChange(r.instances); setStatus({ text: `Профиль применён (параметров: ${r.params})`, err: false })
  }
  return (
    <>
      <div className="panel glass">
        <div className="row"><div><b>Название</b></div><input className="field" style={{ width: 280 }} maxLength={40} value={d.name} onChange={e => set('name', e.target.value)} /></div>
        <div className="row"><div><b>Заметка</b><span className="hint">Видна на странице сборки</span></div><input className="field" style={{ width: 280 }} maxLength={300} value={d.notes} onChange={e => set('notes', e.target.value)} /></div>
        <div className="row"><div><b>В избранное</b></div><label className="switch"><input type="checkbox" checked={d.favorite} onChange={e => set('favorite', e.target.checked)} /><i /></label></div>
        <div className="row" style={{ alignItems: 'flex-start' }}><div><b>Иконка</b></div><div className="icon-pick" style={{ width: 360 }}>{ICON_NAMES.map(n => <button type="button" key={n} className={n === d.icon ? 'on' : ''} onClick={() => set('icon', n)}><img src={iconFor(n)} alt={n} /></button>)}</div></div>
      </div>
      <div className="panel glass">
        <div className="row"><div><b>Загрузчик модов</b><span className="hint">Версия игры: Minecraft {inst.mc}</span></div>
          <select className="dd" value={d.loader} onChange={e => { set('loader', e.target.value as Loader); set('loaderVersion', '') }}>{(Object.keys(LOADER_NAMES) as Loader[]).map(l => <option key={l} value={l}>{LOADER_NAMES[l]}</option>)}</select></div>
        {d.loader !== 'vanilla' && <div className="row"><div><b>Версия загрузчика</b><span className="hint">{lv.length ? '' : 'Нет доступных версий для этой версии игры'}</span></div>
          <select className="dd" value={d.loaderVersion} onChange={e => set('loaderVersion', e.target.value)}><option value="">Автоматически (последняя стабильная)</option>{lv.map(v => <option key={v.version} value={v.version}>{v.version}{v.stable ? '' : ' (нестабильная)'}</option>)}</select></div>}
        <div className="row"><div><b>Оперативная память</b><span className="hint">{d.ramMb ? `${d.ramMb} МБ` : 'Автоматически (по настройкам лаунчера)'}</span></div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Range min={0} max={16384} step={256} value={d.ramMb} onChange={e => set('ramMb', +e.target.value)} /><button className="btn sm" onClick={() => set('ramMb', 0)}>Авто</button></div></div>
        <div className="row"><div><b>Своя Java</b><span className="hint">Пусто — подходящая Java выберется сама</span></div><input className="field" style={{ width: 280 }} placeholder="C:\...\bin\java.exe" value={d.javaPath} onChange={e => set('javaPath', e.target.value)} /></div>
        <div className="row"><div><b>Аргументы JVM</b><span className="hint">Заменяют общие аргументы лаунчера</span></div><input className="field" style={{ width: 280 }} value={d.jvmArgs} onChange={e => set('jvmArgs', e.target.value)} /></div>
        <div className="row"><div><b>Профиль графики</b><span className="hint">{rec ? `Записывает настройки в options.txt. Рекомендуем для вашего ПК (${rec.ramGb} ГБ ОЗУ, ${rec.cores} потоков): «${GFX.find(g => g.id === rec.profile)?.title}»` : ''}</span></div>
          <div className="seg">{GFX.map(g => <button key={g.id} className={gfx === g.id ? 'on' : ''} onClick={() => void applyGfx(g.id)}>{g.title}</button>)}</div></div>
      </div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <button className="btn primary" onClick={() => void submit()} disabled={!d.name.trim()}>Сохранить</button>
        {status && <span className="muted" style={status.err ? { color: '#ff8a82' } : undefined}>{status.text}</span>}
      </div>
    </>
  )
}
