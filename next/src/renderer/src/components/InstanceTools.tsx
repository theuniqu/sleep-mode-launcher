import { useCallback, useEffect, useState } from 'react'
import type { BackupEntry, Instance, WorldEntry } from '@shared/ipc'
import { call } from '../api'

const fmtSize = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`)
const fmtDate = (t: number) => new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/** Миры и резервные копии выбранной сборки, экспорт в .mrpack. */
export function InstanceTools({ inst }: { inst: Instance }) {
  const [worlds, setWorlds] = useState<WorldEntry[]>([])
  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const r = await call('worlds:list', inst.id)
    if (r.ok) { setWorlds(r.worlds); setBackups(r.backups) }
  }, [inst.id])
  useEffect(() => { void load(); const off = window.api.on('worlds:backup', e => { if (e.instanceId === inst.id) void load() }); return off }, [load, inst.id])

  const act = async (key: string, fn: () => Promise<string | null>) => {
    setBusy(key); setMessage('')
    try { const m = await fn(); if (m) setMessage(m) } finally { setBusy(null); void load() }
  }
  const backup = (w: WorldEntry) => act(`b:${w.name}`, async () => { const r = await call('worlds:backup', inst.id, w.name); return r.ok ? `Копия создана: ${r.file}` : r.error })
  const restore = (b: BackupEntry) => act(`r:${b.file}`, async () => {
    if (!window.confirm(`Восстановить мир «${b.world}» из копии от ${fmtDate(b.time)}? Текущее состояние мира сохранится отдельной копией.`)) return null
    const r = await call('worlds:restore', inst.id, b.file); return r.ok ? `Мир «${r.world}» восстановлен` : r.error
  })
  const del = (b: BackupEntry) => act(`d:${b.file}`, async () => { const r = await call('worlds:deleteBackup', inst.id, b.file); return r.ok ? null : r.error })
  const exportPack = () => act('export', async () => {
    const r = await call('packs:export', inst.id, { includeConfig: true, includeResources: true })
    return r.ok ? `Экспортировано: ${r.path} (${fmtSize(r.size)}; ссылок на Modrinth: ${r.linked}, внутри архива: ${r.inArchive})` : (r.error === 'Отменено' ? null : r.error)
  })

  return (
    <>
      <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Миры и копии: «{inst.name}»</span>
        <button className="btn sm" onClick={() => void exportPack()} disabled={busy !== null}>{busy === 'export' ? 'Экспорт…' : 'Экспорт в .mrpack'}</button>
      </div>
      {message && <div className="muted">{message}</div>}
      <div className="panel glass">
        {worlds.length === 0 && <div className="row"><span className="muted">Миров пока нет: они появятся после игры</span></div>}
        {worlds.map(w => (
          <div key={w.name} className="row">
            <div><b>{w.name}</b><span className="hint">изменён {fmtDate(w.modified)}</span></div>
            <button className="btn sm" onClick={() => void backup(w)} disabled={busy !== null}>{busy === `b:${w.name}` ? 'Копирую…' : 'Создать копию'}</button>
          </div>
        ))}
      </div>
      {backups.length > 0 && (
        <div className="panel glass">
          {backups.map(b => (
            <div key={b.file} className="row">
              <div><b>{b.world}</b><span className="hint">{fmtDate(b.time)} · {fmtSize(b.size)}</span></div>
              <div className="ctl" style={{ display: 'flex', gap: 8 }}>
                <button className="btn sm primary" onClick={() => void restore(b)} disabled={busy !== null}>Восстановить</button>
                <button className="btn sm" onClick={() => void del(b)} disabled={busy !== null}>Удалить</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
