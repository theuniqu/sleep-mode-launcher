import { useEffect, useState, type FormEvent } from 'react'
import type { Instance, Loader, VersionList } from '@shared/ipc'
import { call } from '../api'
import { COVER_NAMES, ICON_NAMES, LOADER_NAMES, coverFor, iconFor } from '../instanceArt'

const LOADERS = Object.keys(LOADER_NAMES) as Loader[]

/** Создание сборки: название, версия, загрузчик, иконка и обложка. Проверяет, что загрузчик существует для версии. */
export function InstanceDialog({ versions, onClose, onCreated }: { versions: VersionList | null; onClose: () => void; onCreated: (list: Instance[]) => void }) {
  const [name, setName] = useState('')
  const [mc, setMc] = useState(versions?.latest.release ?? '')
  const [snapshots, setSnapshots] = useState(false)
  const [loader, setLoader] = useState<Loader>('vanilla')
  const [icon, setIcon] = useState('cube')
  const [cover, setCover] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!mc && versions) setMc(versions.latest.release) }, [versions, mc])
  const list = (versions?.versions ?? []).filter(v => v.type === 'release' || (snapshots && v.type === 'snapshot')).slice(0, 120)

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(''); setBusy(true)
    try {
      if (loader !== 'vanilla') {
        const r = await call('loader:versions', loader, mc)
        if (!r.ok) throw new Error(r.error)
        if (!r.versions.length) throw new Error(`${LOADER_NAMES[loader]} недоступен для Minecraft ${mc}`)
      }
      onCreated(await call('inst:save', { name, mc, loader, icon, cover: cover || undefined }))
      onClose()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="modal" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <form className="sheet glass" onSubmit={submit}>
        <h3>Новая сборка</h3>
        <label className="lbl">Название</label>
        <input className="field" autoFocus value={name} maxLength={40} placeholder="Например, Выживание" onChange={e => setName(e.target.value)} style={{ width: '100%' }} />
        <div className="two">
          <div><label className="lbl">Версия игры</label><select className="dd" style={{ width: '100%' }} value={mc} onChange={e => setMc(e.target.value)}>{list.map(v => <option key={v.id} value={v.id}>{v.id}{v.type === 'snapshot' ? ' (снапшот)' : ''}</option>)}</select></div>
          <div><label className="lbl">Загрузчик модов</label><select className="dd" style={{ width: '100%' }} value={loader} onChange={e => setLoader(e.target.value as Loader)}>{LOADERS.map(l => <option key={l} value={l}>{LOADER_NAMES[l]}</option>)}</select></div>
        </div>
        <label className="row" style={{ marginTop: 10, cursor: 'pointer', padding: 0 }}><span className="muted">Показать снапшоты</span><span className="switch"><input type="checkbox" checked={snapshots} onChange={e => setSnapshots(e.target.checked)} /><i /></span></label>
        <label className="lbl">Иконка</label>
        <div className="icon-pick">{ICON_NAMES.map(n => <button type="button" key={n} className={n === icon ? 'on' : ''} onClick={() => setIcon(n)}><img src={iconFor(n)} alt={n} /></button>)}</div>
        <label className="lbl">Обложка</label>
        <div className="cover-pick">
          <button type="button" className={cover === '' ? 'on' : ''} onClick={() => setCover('')} style={{ background: 'var(--field)', color: 'var(--muted)', fontSize: 12 }}>Авто</button>
          {COVER_NAMES.map(n => <button type="button" key={n} className={n === cover ? 'on' : ''} style={{ backgroundImage: `url("${coverFor(n)}")` }} onClick={() => setCover(n)} />)}
        </div>
        {error && <div className="muted" style={{ color: '#ff8a82', marginTop: 12 }}>{error}</div>}
        <div className="sheet-actions"><button type="button" className="btn" onClick={onClose}>Отмена</button><button type="submit" className="btn primary" disabled={!name.trim() || !mc || busy}>{busy ? 'Проверка…' : 'Создать'}</button></div>
      </form>
    </div>
  )
}
