import { useState } from 'react'
import type { CleanCategory, CleanScan, DiagItem, ShareScan } from '@shared/ipc'
import { call } from '../api'

const CATS: Record<CleanCategory, string> = { versions: 'Ненужные версии игры', libraries: 'Неиспользуемые библиотеки', assets: 'Лишние ресурсы игры', java: 'Неиспользуемые версии Java', cache: 'Кэш и остатки загрузок' }
const size = (b: number) => (b > 1073741824 ? `${(b / 1073741824).toFixed(1)} ГБ` : b > 1048576 ? `${(b / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`)
const BADGE: Record<DiagItem['status'], [string, string]> = { ok: ['ok', 'В порядке'], warn: ['warn', 'Внимание'], err: ['err', 'Проблема'] }

/** Диагностика связи, диска, Java и файлов игры + безопасная очистка ненужных данных. */
export function Maintenance() {
  const [items, setItems] = useState<DiagItem[] | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [scan, setScan] = useState<CleanScan | null>(null)
  const [pick, setPick] = useState<Set<CleanCategory>>(new Set())
  const [message, setMessage] = useState('')
  const [share, setShare] = useState<ShareScan | null>(null)

  const diagnose = async () => {
    setBusy('diag'); setError(''); setMessage('')
    const r = await call('diag:run'); setBusy('')
    if (r.ok) setItems(r.items); else setError(r.error)
  }
  const repair = async (it: DiagItem) => {
    if (!it.fix) return
    setBusy('fix:' + it.id); setError('')
    const inst = (await call('inst:list')).find(i => i.id === it.fix!.instanceId)
    const r = await call('game:repair', { instanceId: it.fix.instanceId, versionId: it.fix.versionId, loader: it.fix.loader, loaderVersion: inst?.loaderVersion })
    setBusy('')
    if (r.ok) setMessage('Файлы проверены и восстановлены'); else if (r.error !== 'Отменено') setError(r.error)
    void diagnose()
  }
  const doScan = async () => {
    setBusy('scan'); setError(''); setMessage('')
    const r = await call('clean:scan'); setBusy('')
    if (!r.ok) return setError(r.error)
    setScan(r.scan); setPick(new Set(Object.keys(r.scan.cats) as CleanCategory[]))
  }
  const doClean = async () => {
    setBusy('clean')
    const r = await call('clean:run', [...pick]); setBusy('')
    if (!r.ok) return setError(r.error)
    setMessage(`Освобождено ${size(r.freed)} (удалено объектов: ${r.removed})`); void doScan()
  }
  const doShareScan = async () => {
    setBusy('shscan'); setError(''); setMessage('')
    const r = await call('share:scan'); setBusy('')
    if (r.ok) setShare(r.scan); else setError(r.error)
  }
  const doShare = async () => {
    setBusy('share'); setError('')
    const r = await call('share:run'); setBusy('')
    if (!r.ok) return setError(r.error)
    setMessage(`Освобождено ${size(r.saved)}: общих файлов ${r.linked}${r.failed ? `, не удалось ${r.failed} (диск не поддерживает ссылки или файл занят)` : ''}`); void doShareScan()
  }
  const toggle = (c: CleanCategory) => setPick(p => { const n = new Set(p); if (n.has(c)) n.delete(c); else n.add(c); return n })
  const picked = scan ? [...pick].reduce((s, c) => s + (scan.cats[c]?.size ?? 0), 0) : 0

  return (
    <>
      <div className="section-title">Диагностика</div>
      <div className="panel glass">
        <div className="row"><div><b>Проверка лаунчера</b><span className="hint">Связь с сервисами, место на диске, память, Java и целостность файлов установленных сборок</span></div>
          <button className="btn primary" onClick={() => void diagnose()} disabled={busy !== ''}>{busy === 'diag' ? 'Проверяю…' : 'Запустить'}</button></div>
        {items?.map(it => (
          <div key={it.id} className="row">
            <div><b>{it.name}</b><span className="hint">{it.detail}</span></div>
            <div className="ctl" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {it.fix && <button className="btn sm primary" onClick={() => void repair(it)} disabled={busy !== ''}>{busy === 'fix:' + it.id ? 'Восстанавливаю…' : 'Восстановить файлы'}</button>}
              <span className={`badge ${BADGE[it.status][0]}`}>{BADGE[it.status][1]}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="section-title">Общие файлы сборок</div>
      <div className="panel glass">
        <div className="row"><div><b>Одинаковые моды и ресурсы — на диске один раз</b><span className="hint">Если один и тот же мод, ресурс-пак или шейдер лежит в нескольких сборках, лаунчер оставит одну настоящую копию, а в остальных сборках файлы будут на месте, но не займут место. Копии сборок делаются так же автоматически.</span></div>
          <button className="btn" onClick={() => void doShareScan()} disabled={busy !== ''}>{busy === 'shscan' ? 'Ищу…' : 'Найти повторы'}</button></div>
        {share && (share.saveable > 0
          ? <div className="row"><div><b>Можно освободить {size(share.saveable)}</b><span className="hint">Повторяющихся файлов: {share.duplicates}{share.alreadyShared ? ` · уже общих: ${size(share.alreadyShared)}` : ''}</span></div><button className="btn primary" onClick={() => void doShare()} disabled={busy !== ''}>{busy === 'share' ? 'Объединяю…' : 'Объединить'}</button></div>
          : <div className="row"><span className="muted">{share.alreadyShared ? `Уже экономится ${size(share.alreadyShared)}. Новых повторов нет` : 'Повторов не найдено'}</span></div>)}
      </div>
      <div className="section-title">Очистка</div>
      <div className="panel glass">
        <div className="row"><div><b>Освободить место</b><span className="hint">Версии, библиотеки, ресурсы и Java, которые не нужны ни одной сборке. Миры и моды не затрагиваются</span></div>
          <button className="btn" onClick={() => void doScan()} disabled={busy !== ''}>{busy === 'scan' ? 'Ищу…' : 'Найти лишнее'}</button></div>
        {scan && Object.keys(scan.cats).length === 0 && <div className="row"><span className="muted">Лишнего не найдено</span></div>}
        {scan && (Object.keys(scan.cats) as CleanCategory[]).map(c => (
          <label key={c} className="row" style={{ cursor: 'pointer' }}>
            <div><b>{CATS[c]}</b><span className="hint">{scan.cats[c]!.count} шт. · {size(scan.cats[c]!.size)}</span></div>
            <span className="switch"><input type="checkbox" checked={pick.has(c)} onChange={() => toggle(c)} /><i /></span>
          </label>
        ))}
        {scan && Object.keys(scan.cats).length > 0 && <div className="row"><span className="muted">Будет освобождено: {size(picked)}</span><button className="btn primary" onClick={() => void doClean()} disabled={busy !== '' || pick.size === 0}>{busy === 'clean' ? 'Удаляю…' : 'Очистить'}</button></div>}
        {message && <div className="row"><span className="muted">{message}</span></div>}
        {error && <div className="row"><span className="muted" style={{ color: '#ff8a82' }}>{error}</span></div>}
      </div>
    </>
  )
}
