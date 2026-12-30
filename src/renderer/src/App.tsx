import { useEffect } from 'react'
import { useStore } from './store'
import { TopBar } from './components/TopBar'
import { Sidebar } from './components/Sidebar'
import { ChatView } from './components/ChatView'
import { Composer } from './components/Composer'
import { ArtifactPanel } from './components/ArtifactPanel'
import { VideoPanel } from './components/VideoPanel'
import { SettingsModal } from './components/SettingsModal'
import { AboutModal } from './components/AboutModal'
import { Toasts } from './components/Toasts'

export default function App(): JSX.Element {
  const { ready, init, segment, settingsOpen, aboutOpen } = useStore()

  useEffect(() => {
    void init()
  }, [init])

  if (!ready) {
    return (
      <div className="boot">
        <div className="boot-logo">◆</div>
        <div>Koda Studio yüklənir…</div>
      </div>
    )
  }

  return (
    <div className="app">
      <TopBar />
      <div className="body">
        <Sidebar />
        <main className="center">
          {segment === 'video' ? (
            <VideoPanel />
          ) : (
            <>
              <ChatView />
              <Composer />
            </>
          )}
        </main>
        <ArtifactPanel />
      </div>
      {settingsOpen && <SettingsModal />}
      {aboutOpen && <AboutModal />}
      <Toasts />
    </div>
  )
}
