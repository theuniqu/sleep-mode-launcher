import { useEffect, useState } from 'react'
import { SettingsProvider } from './useSettings'
import { PlayProvider, usePlay } from './play'
import { Sidebar, type PageId } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { Footer } from './components/Footer'
import { Home } from './pages/Home'
import { Library } from './pages/Library'
import { SettingsPage } from './pages/SettingsPage'
import { Shots } from './pages/Shots'
import { News } from './pages/News'
import { AuthorProjects } from './pages/AuthorProjects'
import { ModsPage } from './pages/ModsPage'
import { DropZone } from './components/DropZone'
import { Festive } from './components/Festive'

export function App() {
  return <SettingsProvider><PlayProvider><Shell /></PlayProvider></SettingsProvider>
}

function Shell() {
  const [page, setPage] = useState<PageId>('home')
  const { reloadInstances } = usePlay()
  useEffect(reloadInstances, [page, reloadInstances])
  return (
    <>
      <Festive />
      <Sidebar page={page} onNavigate={setPage} />
      <TopBar page={page} onNavigate={setPage} />
      <main className="content">
        <div id="view" key={page}>
          {page === 'home' && <Home onNavigate={setPage} />}
          {page === 'library' && <Library onNavigate={setPage} />}
          {page === 'settings' && <SettingsPage />}
          {page === 'mods' && <ModsPage />}
          {page === 'shots' && <Shots />}
          {page === 'news' && <News onNavigate={setPage} />}
        {page === 'author' && <AuthorProjects onNavigate={setPage} />}
        </div>
      </main>
      <Footer onNavigate={setPage} />
      <DropZone onDone={reloadInstances} />
    </>
  )
}
