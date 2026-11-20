import { useEffect, useRef, useState } from 'react'
import type { Skin } from '@shared/ipc'
import { call } from '../api'
import { SkinViewer } from './SkinViewer'
import { STEVE_ID } from './useActiveSkin'

interface Props { skins: Skin[]; currentId: string | null; accountId: string | null; onClose: (changed: boolean) => void }

/** Выбор скина: стандартный Стив, загруженные файлы и скины игроков по нику. */
export function SkinDialog({ skins, currentId, accountId, onClose }: Props) {
  const [list, setList] = useState(skins)
  const [sel, setSel] = useState<string>(currentId ?? STEVE_ID)
  const [nick, setNick] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(false) }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])

  const current = list.find(s => s.id === sel) ?? null
  const add = async (name: string, data: string, slim: boolean) => {
    const r = await call('skins:add', name, data, slim)
    if (!r.ok) return setError(r.error)
    setList(r.list); setSel(r.skin.id); setError('')
  }
  const upload = (f: File | undefined) => {
    if (!f) return
    const reader = new FileReader()
    reader.onload = () => {
      const data = String(reader.result)
      const img = new Image()
      img.onload = () => {
        // автоопределение тонких рук по прозрачности 4-го столбца текстуры руки
        const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
        const x = cv.getContext('2d', { willReadFrequently: true })!; x.drawImage(img, 0, 0)
        const slim = img.height >= 64 && x.getImageData(55, 24, 1, 1).data[3] === 0 && x.getImageData(54, 24, 1, 1).data[3] === 0
        void add(f.name, data, slim)
      }
      img.src = data
    }
    reader.readAsDataURL(f)
  }
  const byNick = async () => {
    setBusy(true); setError('')
    const r = await call('skins:fetch', nick)
    setBusy(false)
    if (!r.ok) return setError(r.error)
    await add(r.name, r.data, r.slim)
  }
  const done = async () => {
    if (accountId) await call('acc:setSkin', accountId, sel === STEVE_ID ? null : sel)
    onClose(true)
  }
  const remove = async (id: string) => { setList(await call('skins:delete', id)); if (sel === id) setSel(STEVE_ID) }
  const setModel = async (slim: boolean) => { if (current) setList(await call('skins:model', current.id, slim)) }

  return (
    <div className="modal" onMouseDown={e => { if (e.target === e.currentTarget) onClose(false) }}>
      <div className="sheet glass" style={{ width: 820, maxWidth: '94vw' }}>
        <h3>Выбор скина</h3>
        <div style={{ display: 'flex', gap: 20 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button className={`sk ${sel === STEVE_ID ? 'on' : ''}`} onClick={() => setSel(STEVE_ID)}><b>Стив</b></button>
              {list.map(s => (
                <div key={s.id} style={{ position: 'relative' }}>
                  <button className={`sk ${sel === s.id ? 'on' : ''}`} onClick={() => setSel(s.id)}><b>{s.name}</b></button>
                  <button className="btn sm" style={{ position: 'absolute', top: -6, right: -6, padding: '2px 8px' }} onClick={() => void remove(s.id)} title="Удалить скин">×</button>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 18, alignItems: 'center' }}>
              <button className="btn" onClick={() => file.current?.click()}>Загрузить файл</button>
              <input ref={file} type="file" accept="image/png" hidden onChange={e => { upload(e.target.files?.[0]); e.target.value = '' }} />
              <input className="field" placeholder="Скин по нику" value={nick} onChange={e => setNick(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void byNick() }} style={{ flex: 1 }} />
              <button className="btn" onClick={() => void byNick()} disabled={busy || nick.trim().length < 3}>{busy ? '…' : 'Скачать'}</button>
            </div>
            {error && <div className="muted" style={{ color: '#ff8a82', marginTop: 10 }}>{error}</div>}
            <p className="muted" style={{ fontSize: 12.5, marginTop: 14 }}>Скин виден в лаунчере. Чтобы он отображался в игре, он должен быть установлен на лицензионном аккаунте (minecraft.net); офлайн-аккаунты в игре получают стандартный скин.</p>
          </div>
          <div className="panel glass" style={{ width: 260, padding: 12, textAlign: 'center' }}>
            <SkinViewer src={current?.data} slim={current?.slim} />
            <b>{current?.name ?? 'Стив'}</b>
            {current && <div className="seg" style={{ marginTop: 8 }}>
              <button className={!current.slim ? 'on' : ''} onClick={() => void setModel(false)}>Классика</button>
              <button className={current.slim ? 'on' : ''} onClick={() => void setModel(true)}>Тонкие руки</button>
            </div>}
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
          <button className="btn" onClick={() => onClose(false)}>Отмена</button>
          <button className="btn primary" onClick={() => void done()}>Готово</button>
        </div>
      </div>
    </div>
  )
}
