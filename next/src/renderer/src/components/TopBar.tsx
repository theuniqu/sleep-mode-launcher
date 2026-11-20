import { useEffect, useState } from 'react'
import type { AccountList, JavaEntry } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import { usePlay } from '../play'
import { Icon, type IconName } from '../icons'
import type { PageId } from './Sidebar'

function Stat({ icon, label, value, warn }: { icon: IconName; label: string; value: string; warn?: boolean }) {
  return <div className={`tstat ${warn ? 'warn' : ''}`}><Icon name={icon} /><div><small>{label}</small><b>{value}</b></div></div>
}

/** Верхняя строка: состояние сервисов, Java, память и профиль. Справа оставлено место под кнопки окна. */
export function TopBar({ page, onNavigate }: { page: PageId; onNavigate: (p: PageId) => void }) {
  const { settings } = useSettings()
  const { versions } = usePlay()
  const [acc, setAcc] = useState<AccountList>({ active: null, list: [] })
  const [java, setJava] = useState<JavaEntry[] | null>(null)
  useEffect(() => { void call('acc:list').then(setAcc) }, [page])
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
      <button className="acct" onClick={() => onNavigate('settings')}>
        <div className="avatar">{(active?.name ?? '?')[0]?.toUpperCase()}</div>
        <div><b>{active?.name ?? 'Войдите в аккаунт'}</b><small>{active ? (active.type === 'microsoft' ? 'Microsoft-аккаунт' : 'Офлайн-профиль') : 'Офлайн или Microsoft'}</small></div>
      </button>
    </header>
  )
}
