import { useEffect, useState } from 'react'
import type { JavaEntry } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import { usePlay } from '../play'
import { Icon, type IconName } from '../icons'
import type { PageId } from './Sidebar'
import { useActiveSkin } from '../skin/useActiveSkin'
import { MsLogin } from './MsLogin'
import { skinHead } from '../skin/model'

function Stat({ icon, label, value, warn }: { icon: IconName; label: string; value: string; warn?: boolean }) {
  return <div className={`tstat ${warn ? 'warn' : ''}`}><Icon name={icon} /><div><small>{label}</small><b>{value}</b></div></div>
}

/** Верхняя строка: состояние сервисов, Java, память и профиль. Справа оставлено место под кнопки окна. */
export function TopBar({ page, onNavigate }: { page: PageId; onNavigate: (p: PageId) => void }) {
  const { settings } = useSettings()
  const { versions } = usePlay()
  const { accounts: acc, skin, reload } = useActiveSkin()
  const [head, setHead] = useState('')
  const [java, setJava] = useState<JavaEntry[] | null>(null)
  useEffect(() => { void reload() }, [page, reload])
  useEffect(() => { let off = false; if (!skin) { setHead(''); return } void skinHead(skin.data).then(u => { if (!off) setHead(u) }).catch(() => undefined); return () => { off = true } }, [skin])
  useEffect(() => { void call('java:list').then(setJava) }, [])
  const active = acc.list.find(a => a.id === acc.active)
  const maxJava = java?.reduce((m, j) => Math.max(m, j.major), 0) ?? 0
  const offline = versions?.offline ?? false
  return (
    <header className="topbar">
      <Stat icon="check" label="Mojang" value={versions ? (offline ? 'офлайн' : 'онлайн') : '…'} warn={offline} />
      <Stat icon="java" label="Java" value={java === null ? '…' : maxJava ? `${maxJava} · Temurin` : 'ставится сама'} />
      <Stat icon="memory" label="Память" value={settings.autoRam ? 'автоподбор' : `${(settings.ramMb / 1024).toFixed(1).replace('.', ',')} ГБ`} />
      <div className="spacer" />
      {active?.type !== 'microsoft' && <MsLogin compact={Boolean(active)} onSettings={() => onNavigate('settings')} />}
      <button className="acct" onClick={() => onNavigate('settings')}>
        {active && head ? <img className="avatar" src={head} alt="" style={{ imageRendering: 'pixelated' }} /> : <div className="avatar">{(active?.name ?? '?')[0]?.toUpperCase()}</div>}
        <div><b>{active?.name ?? 'Нет профиля'}</b><small>{active ? (active.type === 'microsoft' ? 'Microsoft-аккаунт' : 'Офлайн-профиль') : 'Нужен вход'}</small></div>
      </button>
    </header>
  )
}
