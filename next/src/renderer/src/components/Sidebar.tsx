import { useEffect, useState } from 'react'
import type { AccountList } from '@shared/ipc'
import { call } from '../api'
import { Icon, type IconName } from '../icons'
import logo from '../assets/brand/icon-128.png'

export type PageId = 'home' | 'library' | 'mods' | 'shots' | 'news' | 'settings'
const MAIN: { id: PageId; title: string; icon: IconName }[] = [
  { id: 'home', title: 'Главная', icon: 'home' },
  { id: 'library', title: 'Сборки', icon: 'grid' },
  { id: 'mods', title: 'Моды', icon: 'cube' },
  { id: 'shots', title: 'Скриншоты', icon: 'camera' },
  { id: 'news', title: 'Что нового', icon: 'star' }
]

export function Sidebar({ page, onNavigate }: { page: PageId; onNavigate: (p: PageId) => void }) {
  const [acc, setAcc] = useState<AccountList>({ active: null, list: [] })
  useEffect(() => { void call('acc:list').then(setAcc) }, [page])
  const active = acc.list.find(a => a.id === acc.active)
  const item = (id: PageId, title: string, icon: IconName) => (
    <button key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => onNavigate(id)}>
      <Icon name={icon} /><span>{title}</span>
    </button>
  )
  return (
    <aside className="sidebar glass">
      <div className="brand"><img src={logo} alt="" /><div><b>Sleep Mode</b><span>Launcher</span></div></div>
      <div className="side-label">Главное меню</div>
      {MAIN.map(m => item(m.id, m.title, m.icon))}
      <div className="spacer" />
      <div className="side-label">Система</div>
      {item('settings', 'Настройки', 'gear')}
      <div className="profile">
        <div className="avatar">{(active?.name ?? '?')[0]?.toUpperCase()}</div>
        <div><b>{active?.name ?? 'Войдите в аккаунт'}</b><span>{active ? (active.type === 'microsoft' ? 'Microsoft-аккаунт' : 'Офлайн-аккаунт') : 'Офлайн или Microsoft'}</span></div>
      </div>
    </aside>
  )
}
