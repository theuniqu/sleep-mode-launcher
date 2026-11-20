import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GameState, Instance, Loader, PlayState, Progress, VersionList } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import type { PageId } from '../components/Sidebar'
import { SkinViewer } from '../skin/SkinViewer'
import { SkinDialog } from '../skin/SkinDialog'
import { STEVE_ID, useActiveSkin } from '../skin/useActiveSkin'

const fmtSpeed = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} МБ/с` : `${Math.round(b / 1024)} КБ/с`)

export function Home({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { settings } = useSettings()
  const [instances, setInstances] = useState<Instance[]>([])
  const [versions, setVersions] = useState<VersionList | null>(null)
  const [state, setState] = useState<PlayState>({ state: 'install' })
  const [game, setGame] = useState<GameState>({ busy: false, running: false, instanceId: null })
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState('')
  const [skinDialog, setSkinDialog] = useState(false)
  const { skin, skins, accounts, reload: reloadSkin } = useActiveSkin()
  const activeAcc = accounts.list.find(a => a.id === accounts.active) ?? null

  useEffect(() => {
    void call('inst:list').then(setInstances)
    void call('versions:list').then(r => { if (r.ok) setVersions(r) })
    void call('mc:state').then(setGame)
    const offP = window.api.on('mc:progress', setProgress)
    const offS = window.api.on('mc:status', s => {
      setGame({ busy: s.state !== 'exited', running: s.state === 'running', instanceId: s.instanceId })
      if (s.state === 'exited') { setProgress(null); if (s.error) setError(s.error); else if (s.code && s.code !== 0) setError(`Игра завершилась с кодом ${s.code}`) }
    })
    return () => { offP(); offS() }
  }, [])

  const selected = instances.find(i => i.id === settings.selectedInstance) ?? null
  const latest = versions?.latest.release ?? null
  const target = useMemo(() => {
    const versionId = selected?.mc ?? settings.selectedVersion ?? latest
    const loader: Loader = selected?.loader ?? settings.selectedLoader
    return versionId ? { versionId, loader, instanceId: selected?.id ?? null, loaderVersion: selected?.loaderVersion } : null
  }, [selected, settings.selectedVersion, settings.selectedLoader, latest])

  const refreshStatus = useCallback(() => { if (target) void call('game:status', { versionId: target.versionId, loader: target.loader }).then(setState) }, [target])
  useEffect(refreshStatus, [refreshStatus, game.busy])

  const play = async () => {
    if (!target) return
    setError('')
    const r = await call('mc:play', { instanceId: target.instanceId, versionId: target.versionId, loader: target.loader, loaderVersion: target.loaderVersion })
    if (!r.ok && r.error !== 'Отменено') setError(r.error)
  }

  const label = game.running ? 'Остановить' : game.busy ? `${progress?.percent ?? 0}%` : state.state === 'install' ? 'Установить' : state.state === 'update' ? 'Обновить' : 'Играть'
  const onClick = () => { if (game.running) void call('mc:stop'); else if (!game.busy) void play() }
  const title = selected ? selected.name : `Minecraft ${target?.versionId ?? '…'}`

  return (
    <>
      <div className="hero glass">
        <div>
          <div className="eyebrow">{selected ? 'Выбранная сборка' : 'Быстрый запуск'}</div>
          <h1>{title}</h1>
          <div className="meta">
            <span className="badge ok">{target?.versionId ?? '—'}</span>
            <span className="badge">{target?.loader ?? 'vanilla'}</span>
            {state.state === 'install' && <span className="badge warn">Требуется установка</span>}
            {state.state === 'update' && <span className="badge warn">Есть обновление загрузчика</span>}
          </div>
          <div className="hero-actions">
            <button className={`play ${game.running ? 'stop' : ''}`} onClick={onClick} disabled={!target || (game.busy && !game.running)}><span className="lbl">{label}</span></button>
            {game.busy && !game.running && <button className="btn" onClick={() => void call('mc:cancel')}>Отмена</button>}
            {!game.busy && <button className="btn" onClick={() => onNavigate('library')}>Сборки</button>}
          </div>
          {game.busy && !game.running && progress && (
            <div style={{ marginTop: 16, maxWidth: 420 }}>
              <div className="bar"><i style={{ width: `${progress.percent}%` }} /></div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{progress.stage}{progress.speed > 0 ? ` · ${fmtSpeed(progress.speed)}` : ''}</div>
            </div>
          )}
          {error && <div className="muted" style={{ marginTop: 12, color: '#ff8a82' }}>{error}</div>}
        </div>
        <div className="skin-wrap">
          <SkinViewer src={skin?.data} slim={skin?.slim} />
          <button className="btn sm" onClick={() => setSkinDialog(true)}>Сменить скин</button>
        </div>
      </div>
      {skinDialog && <SkinDialog skins={skins} currentId={skin?.id ?? STEVE_ID} accountId={activeAcc?.id ?? null} onClose={changed => { setSkinDialog(false); if (changed) void reloadSkin() }} />}
      <div className="stats">
        <div className="stat glass"><label>Сборок</label><b>{instances.length}</b><small>{instances.filter(i => i.favorite).length} в избранном</small></div>
        <div className="stat glass"><label>Версия Minecraft</label><b>{latest ?? '—'}</b><small>последняя</small></div>
        <div className="stat glass"><label>Каталог версий</label><b>{versions?.offline ? 'Офлайн' : 'Онлайн'}</b><small>Mojang</small></div>
      </div>
    </>
  )
}
