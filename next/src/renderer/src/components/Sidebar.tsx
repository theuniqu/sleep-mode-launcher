import { Icon, type IconName } from '../icons'
import { usePlay } from '../play'
import { useSettings } from '../useSettings'
import { isFestive } from '@shared/festive'

export type PageId = 'home' | 'library' | 'mods' | 'shots' | 'news' | 'author' | 'settings'
const MAIN: { id: PageId; title: string; icon: IconName }[] = [
  { id: 'home', title: 'Главная', icon: 'home' },
  { id: 'library', title: 'Сборки', icon: 'grid' },
  { id: 'mods', title: 'Моды', icon: 'cube' },
  { id: 'shots', title: 'Скриншоты', icon: 'camera' },
  { id: 'news', title: 'Что нового', icon: 'star' },
  { id: 'author', title: 'Авторские проекты', icon: 'moon' },
  { id: 'settings', title: 'Настройки', icon: 'gear' }
]

/** Левая колонка: логотип, разделы и постоянная кнопка запуска выбранной сборки. */
export function Sidebar({ page, onNavigate }: { page: PageId; onNavigate: (p: PageId) => void }) {
  const { instances, selected, target, game, progress, stats, label, click, cancel } = usePlay()
  const festive = isFestive(useSettings().settings.festive)
  const preparing = game.busy && !game.running
  return (
    <aside className="sidebar">
      <div className="brand"><svg viewBox="0 0 32 32" aria-hidden><path d="M21 4a12 12 0 1 0 7 21A10 10 0 0 1 21 4z" /><path className="st" d="M26 6l.8 2.2L29 9l-2.2.8L26 12l-.8-2.2L23 9l2.2-.8z" />{festive && <g transform="rotate(-24 13 6)"><path className="hat" d="M6 6C7 0 13-3 21-1c-3 1-3 4-2 7z" /><rect className="fur" x="4.5" y="4.8" width="16" height="3.6" rx="1.8" /><circle className="fur" cx="21.5" cy="-.4" r="2.1" /></g>}</svg><b>Sleep Mode</b></div>
      <nav className="nav">
        {MAIN.map(m => (
          <button key={m.id} className={`nav-item ${page === m.id ? 'active' : ''}`} onClick={() => onNavigate(m.id)}>
            <Icon name={m.icon} /><span>{m.title}</span>
            {m.id === 'library' && instances.length > 0 && <em>{instances.length}</em>}
          </button>
        ))}
      </nav>
      <div className="spacer" />
      {preparing && progress && <div className="dock-prog"><div className="bar"><i style={{ width: `${progress.percent}%` }} /></div><small>{progress.stage}</small></div>}
      {game.running && stats && (
        <div className="dock-stats" title="Память и загрузка процессора запущенной игры">
          <span><small>Память</small><b>{stats.ramMb >= 1024 ? `${(stats.ramMb / 1024).toFixed(1)} ГБ` : `${stats.ramMb} МБ`}</b></span>
          <span><small>Процессор</small><b>{stats.cpuPct}%</b></span>
        </div>
      )}
      <div className="play-dock">
        <button className={`play ${game.running ? 'stop' : ''}`} onClick={click} disabled={!target || preparing}><span className="lbl">{label}</span></button>
        {preparing && <button className="dock-cancel" onClick={cancel}>Отмена</button>}
      </div>
      <button className="cur-inst" onClick={() => onNavigate('library')}>
        <Icon name="pin" />
        <span><small>Выбранная сборка</small><b>{selected ? `${selected.name} · ${selected.mc}` : `Minecraft ${target?.versionId ?? '…'}`}</b></span>
      </button>
    </aside>
  )
}
