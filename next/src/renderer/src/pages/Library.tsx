import { useEffect, useState, type FormEvent } from 'react'
import type { Instance, VersionList } from '@shared/ipc'
import { call } from '../api'

export function Library() {
  const [list, setList] = useState<Instance[]>([])
  const [versions, setVersions] = useState<VersionList | null>(null)
  const [name, setName] = useState('')
  const [mc, setMc] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    void call('inst:list').then(setList)
    void call('versions:list').then(r => { if (r.ok) { setVersions(r); setMc(r.latest.release) } })
  }, [])

  const create = async (e: FormEvent) => {
    e.preventDefault(); setError('')
    try { setList(await call('inst:save', { name, mc })); setName('') } catch (err) { setError((err as Error).message) }
  }
  const releases = (versions?.versions ?? []).filter(v => v.type === 'release').slice(0, 60)
  return (
    <>
      <h2 className="title">Сборки</h2>
      <form className="panel glass" onSubmit={create} style={{ display: 'flex', gap: 12, padding: 16, alignItems: 'center' }}>
        <input className="field" placeholder="Название сборки" value={name} onChange={e => setName(e.target.value)} style={{ flex: 1 }} />
        <select className="dd" value={mc} onChange={e => setMc(e.target.value)}>{releases.map(v => <option key={v.id} value={v.id}>{v.id}</option>)}</select>
        <button className="btn primary" type="submit" disabled={!name.trim() || !mc}>Создать</button>
      </form>
      {error && <div className="muted">{error}</div>}
      <div className="grid">
        {list.map(i => (
          <div key={i.id} className="inst">
            <div className="body"><b>{i.name}</b><span className="muted">Minecraft {i.mc}</span>
              <div><button className="btn sm" onClick={async () => setList(await call('inst:delete', i.id))}>Удалить</button></div>
            </div>
          </div>
        ))}
        {list.length === 0 && <div className="empty"><b>Сборок пока нет</b><span>Создайте первую выше.</span></div>}
      </div>
    </>
  )
}
