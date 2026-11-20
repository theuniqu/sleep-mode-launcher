import { useState } from 'react'
import { SettingsProvider } from './useSettings'
import { Sidebar, type PageId } from './components/Sidebar'
import { Home } from './pages/Home'
import { Library } from './pages/Library'
import { SettingsPage } from './pages/SettingsPage'
import { Placeholder } from './pages/Placeholder'

export function App() {
  return <SettingsProvider><Shell /></SettingsProvider>
}

function Shell() {
  const [page, setPage] = useState<PageId>('home')
  return (
    <>
      <Sidebar page={page} onNavigate={setPage} />
      <main className="content">
        <div id="view" key={page}>
          {page === 'home' && <Home onNavigate={setPage} />}
          {page === 'library' && <Library />}
          {page === 'settings' && <SettingsPage />}
          {page === 'mods' && <Placeholder title="Моды" note="Каталог Modrinth появится на следующем этапе переписывания." />}
          {page === 'shots' && <Placeholder title="Скриншоты" note="Галерея скриншотов появится на следующем этапе." />}
          {page === 'news' && <Placeholder title="Что нового" note="Журнал изменений появится на следующем этапе." />}
        </div>
      </main>
    </>
  )
}
