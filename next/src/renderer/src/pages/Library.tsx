import { useEffect, useState, type FormEvent } from 'react'
import type { Instance, Loader, VersionList } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import { InstanceTools } from '../components/InstanceTools'

const LOADERS: Loader[] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge']

export function Library() {
  const { settings, save } = useSettings()
  const [list, setList] = useState<Instance[]>([])
  const [versions, setVersions] = useState<VersionList | null>(null)
  const [name, setName] = useState('')
  const [mc, setMc] = useState('')
  const [loader, setLoader] = useState<Loader>('vanilla')
  const [error, setError] = useState('')
  const [importing, setImporting] = useState<string | null>(null)
  useEffect(() => {
    void call('inst:list').then(setList)
    void call('versions:list').then(r => { if (r.ok) { setVersions(r); setMc(r.latest.release) } })
  }, [])

  // Проверяем, что для выбранной версии есть загрузчик, до создания сборки
  const create = async (e: FormEvent) => {
    e.preventDefault(); setError('')
    if (loader !== 'vanilla') {
      const r = await call('loader:versions', loader, mc)
      if (!r.ok) return setError(r.error)
      if (!r.versions.length) return setError(`${loader} недоступен для Minecraft ${mc}`)
    }
    try { setList(await call('inst:save', { name, mc, loader })); setName('') } catch (err) { setError((err as Error).message) }
  }
  const importPack = async () => {
    setError(''); setImporting('Выбор файла…')
    const off = window.api.on('packs:progress', p => setImporting(`${p.stage} · ${p.percent}%`))
    const r = await call('packs:import')
    off(); setImporting(null)
    if (!r.ok) { if (r.error !== 'Отменено') setError(r.error); return }
    setList(await call('inst:list'))
    if (r.failed.length) setError(`Сборка «${r.instance.name}» установлена, но не скачано файлов: ${r.failed.length}`)
  }
  const selected = list.find(i => i.id === settings.selectedInstance) ?? null
  const releases = (versions?.versions ?? []).filter(v => v.type === 'release').slice(0, 80)
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h2 className="title">Сборки</h2>
        <button className="btn" onClick={() => void importPack()} disabled={importing !== null}>{importing ?? 'Импорт .mrpack / CurseForge'}</button>
      </div>
      <form className="panel glass" onSubmit={create} style={{ display: 'flex', gap: 12, padding: 16, alignItems: 'center' }}>
        <input className="field" placeholder="Название сборки" value={name} onChange={e => setName(e.target.value)} style={{ flex: 1 }} />
        <select className="dd" value={mc} onChange={e => setMc(e.target.value)}>{releases.map(v => <option key={v.id} value={v.id}>{v.id}</option>)}</select>
        <select className="dd" value={loader} onChange={e => setLoader(e.target.value as Loader)}>{LOADERS.map(l => <option key={l} value={l}>{l}</option>)}</select>
        <button className="btn primary" type="submit" disabled={!name.trim() || !mc}>Создать</button>
      </form>
      {error && <div className="muted" style={{ color: '#ff8a82' }}>{error}</div>}
      <div className="grid">
        {list.map(i => (
          <div key={i.id} className={`inst ${settings.selectedInstance === i.id ? 'running' : ''}`}>
            <div className="body"><b>{i.name}</b><span className="muted">Minecraft {i.mc} · {i.loader}</span>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn sm primary" onClick={() => void save({ selectedInstance: i.id })}>{settings.selectedInstance === i.id ? 'Выбрана' : 'Выбрать'}</button>
                <button className="btn sm" onClick={async () => { setList(await call('inst:delete', i.id)); if (settings.selectedInstance === i.id) void save({ selectedInstance: null }) }}>Удалить</button>
              </div>
            </div>
          </div>
        ))}
        {list.length === 0 && <div className="empty"><b>Сборок пока нет</b><span>Создайте первую выше.</span></div>}
      </div>
      {selected && <InstanceTools key={selected.id} inst={selected} />}
    </>
  )
}
