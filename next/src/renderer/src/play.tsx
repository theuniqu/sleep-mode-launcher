// Общее состояние запуска: кнопка «Играть» в боковой колонке и на главной — одна и та же.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { CrashAnalysis, GameState, Instance, Loader, PlayState, Progress, VersionList } from '@shared/ipc'
import { call } from './api'
import { useSettings } from './useSettings'

export interface CrashInfo { analysis: CrashAnalysis; instanceId: string | null; tail: string[] }
export interface PlayTarget { versionId: string; loader: Loader; instanceId: string | null; loaderVersion?: string }

interface PlayCtx {
  instances: Instance[]
  versions: VersionList | null
  selected: Instance | null
  target: PlayTarget | null
  state: PlayState
  game: GameState
  progress: Progress | null
  /** Память и загрузка ЦП запущенной игры (приходят, пока окно на виду) */
  stats: { ramMb: number; cpuPct: number } | null
  error: string
  crash: CrashInfo | null
  label: string
  /** Кнопка запуска нажата: играть, остановить или ничего (идёт подготовка). */
  click: () => void
  /** Запустить сборку и сразу зайти на сервер. */
  join: (inst: Instance, server: string) => void
  cancel: () => void
  clearCrash: () => void
  reloadInstances: () => void
}

const Ctx = createContext<PlayCtx | null>(null)
export const usePlay = (): PlayCtx => { const c = useContext(Ctx); if (!c) throw new Error('PlayProvider отсутствует'); return c }

export function PlayProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings()
  const [instances, setInstances] = useState<Instance[]>([])
  const [versions, setVersions] = useState<VersionList | null>(null)
  const [state, setState] = useState<PlayState>({ state: 'install' })
  const [game, setGame] = useState<GameState>({ busy: false, running: false, instanceId: null })
  const [progress, setProgress] = useState<Progress | null>(null)
  const [stats, setStats] = useState<{ ramMb: number; cpuPct: number } | null>(null)
  const [error, setError] = useState('')
  const [crash, setCrash] = useState<CrashInfo | null>(null)

  const reloadInstances = useCallback(() => { void call('inst:list').then(setInstances) }, [])
  useEffect(() => {
    reloadInstances()
    void call('versions:list').then(r => { if (r.ok) setVersions(r) })
    void call('mc:state').then(setGame)
    const offP = window.api.on('mc:progress', setProgress)
    const offT = window.api.on('mc:stats', s => setStats({ ramMb: s.ramMb, cpuPct: s.cpuPct }))
    const offS = window.api.on('mc:status', s => {
      setGame({ busy: s.state !== 'exited', running: s.state === 'running', instanceId: s.instanceId })
      if (s.state !== 'running') setStats(null)
      if (s.state === 'exited') {
        setProgress(null)
        if (s.error) setError(s.error)
        else if (s.code && s.code !== 0) { setError(`Игра завершилась с кодом ${s.code}`); if (s.analysis) setCrash({ analysis: s.analysis, instanceId: s.instanceId, tail: s.tail ?? [] }) }
      }
    })
    return () => { offP(); offS(); offT() }
  }, [reloadInstances])

  const selected = instances.find(i => i.id === settings.selectedInstance) ?? null
  const latest = versions?.latest.release ?? null
  const target = useMemo<PlayTarget | null>(() => {
    const versionId = selected?.mc ?? settings.selectedVersion ?? latest
    const loader: Loader = selected?.loader ?? settings.selectedLoader
    return versionId ? { versionId, loader, instanceId: selected?.id ?? null, loaderVersion: selected?.loaderVersion } : null
  }, [selected, settings.selectedVersion, settings.selectedLoader, latest])

  useEffect(() => {
    if (!target) return
    let stale = false
    const { versionId, loader, loaderVersion } = target
    void call('game:status', { versionId, loader, loaderVersion }).then(next => {
      if (!stale) setState(next)
    })
    return () => { stale = true }
  }, [target, game.busy])

  const play = async () => {
    if (!target) return
    setError('')
    const r = await call('mc:play', { instanceId: target.instanceId, versionId: target.versionId, loader: target.loader, loaderVersion: target.loaderVersion })
    if (!r.ok && r.error !== 'Отменено') setError(r.error)
  }
  const join = async (i: Instance, server: string) => {
    setError('')
    const r = await call('mc:play', { instanceId: i.id, versionId: i.mc, loader: i.loader, loaderVersion: i.loaderVersion, server })
    if (!r.ok && r.error !== 'Отменено') setError(r.error)
  }
  const label = game.running ? 'Остановить' : game.busy ? `${progress?.percent ?? 0}%` : state.state === 'install' ? 'Установить' : state.state === 'update' ? 'Обновить' : 'Играть'
  const value: PlayCtx = {
    instances, versions, selected, target, state, game, progress, stats, error, crash, label,
    click: () => { if (game.running) void call('mc:stop'); else if (!game.busy) void play() },
    join: (i, server) => { if (!game.busy) void join(i, server) },
    cancel: () => void call('mc:cancel'),
    clearCrash: () => setCrash(null),
    reloadInstances
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
