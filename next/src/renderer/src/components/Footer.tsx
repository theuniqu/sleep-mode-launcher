import { useEffect, useState } from 'react'
import { call } from '../api'
import type { PageId } from './Sidebar'

export function Footer({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const [version, setVersion] = useState('')
  useEffect(() => { void call('app:info').then(i => setVersion(i.version)) }, [])
  return (
    <footer className="footer">
      <span>© Sleep Mode Launcher {version} · неофициальный лаунчер, не связан с Mojang Studios и Microsoft</span>
      <span className="links">
        <button onClick={() => onNavigate('news')}>Что нового</button>
        <button onClick={() => onNavigate('settings')}>Диагностика</button>
        <button onClick={() => window.open('https://github.com/theuniqu/sleep-mode-launcher')}>GitHub</button>
      </span>
    </footer>
  )
}
