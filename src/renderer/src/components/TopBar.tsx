import { useStore } from '../store'
import type { SegmentId } from '@shared/types'

const SEGMENTS: Array<{ id: SegmentId; label: string; icon: string }> = [
  { id: 'chat', label: 'Söhbət', icon: '💬' },
  { id: 'coding', label: 'Kod', icon: '⌨️' },
  { id: 'design', label: 'Dizayn', icon: '🎨' },
  { id: 'video', label: 'Video', icon: '🎬' }
]

export function TopBar(): JSX.Element {
  const { segment, setSegment, workspacePath, pickWorkspace, online, activeModel, toggleSettings, toggleAbout } =
    useStore()

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">◆</span>
        <span className="brand-name">Koda Studio</span>
      </div>

      <nav className="segments">
        {SEGMENTS.map((s) => (
          <button
            key={s.id}
            className={'seg' + (segment === s.id ? ' active' : '')}
            onClick={() => setSegment(s.id)}
            data-testid={`seg-${s.id}`}
          >
            <span>{s.icon}</span> {s.label}
          </button>
        ))}
      </nav>

      <div className="topbar-right">
        <button className="ws-indicator" onClick={() => void pickWorkspace()} title="İşçi qovluğu seç" data-testid="workspace-btn">
          📁 {workspacePath ? shorten(workspacePath) : 'Qovluq seç'}
        </button>

        <div className={'model-indicator' + (activeModel?.usedFallback ? ' fallback' : '')} data-testid="model-indicator">
          {activeModel ? (
            <>
              <span className="dot" /> {activeModel.providerLabel}: {activeModel.model}
              {activeModel.usedFallback && <span className="fb-tag">fallback</span>}
            </>
          ) : (
            <>
              <span className="dot idle" /> model: hazır
            </>
          )}
        </div>

        <div className={'conn ' + (online ? 'ok' : 'down')} data-testid="conn-status">
          {online ? '● Onlayn' : '● Bağlantı yoxdur'}
        </div>

        <button className="icon-btn" onClick={() => toggleAbout(true)} title="Haqqında / Lisenziyalar">ⓘ</button>
        <button className="icon-btn" onClick={() => toggleSettings(true)} title="Tənzimləmələr" data-testid="settings-btn">⚙</button>
      </div>
    </header>
  )
}

function shorten(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/')
  return parts.length > 2 ? '…/' + parts.slice(-2).join('/') : p
}
