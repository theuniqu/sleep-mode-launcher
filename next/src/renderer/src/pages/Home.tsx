import { useEffect, useState } from 'react'
import type { Instance, VersionList } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import type { PageId } from '../components/Sidebar'

export function Home({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { settings } = useSettings()
  const [instances, setInstances] = useState<Instance[]>([])
  const [versions, setVersions] = useState<VersionList | null>(null)
  useEffect(() => {
    void call('inst:list').then(setInstances)
    void call('versions:list').then(r => { if (r.ok) setVersions(r) })
  }, [])
  const selected = instances.find(i => i.id === settings.selectedInstance) ?? null
  const latest = versions?.latest.release ?? '—'
  const title = selected ? selected.name : `Minecraft ${settings.selectedVersion ?? latest}`
  return (
    <>
      <div className="hero glass">
        <div>
          <div className="eyebrow">{selected ? 'Выбранная сборка' : 'Быстрый запуск'}</div>
          <h1>{title}</h1>
          <div className="meta">
            <span className="badge ok">{selected?.mc ?? settings.selectedVersion ?? latest}</span>
            <span className="badge">{selected ? selected.loader : settings.selectedLoader}</span>
          </div>
          <div className="hero-actions">
            <button className="play" disabled title="Запуск игры переносится на следующем этапе"><span className="lbl">Играть</span></button>
            <button className="btn" onClick={() => onNavigate('library')}>Сборки</button>
          </div>
        </div>
      </div>
      <div className="stats">
        <div className="stat"><label>Сборок</label><b>{instances.length}</b><span>{instances.filter(i => i.favorite).length} в избранном</span></div>
        <div className="stat"><label>Версия Minecraft</label><b>{latest}</b><span>последняя</span></div>
        <div className="stat"><label>Каталог версий</label><b>{versions?.offline ? 'Офлайн' : 'Онлайн'}</b><span>Mojang</span></div>
      </div>
    </>
  )
}
