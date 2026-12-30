import { useStore } from '../store'

const SEG_ICON: Record<string, string> = { chat: '💬', coding: '⌨️', design: '🎨', video: '🎬' }

export function Sidebar(): JSX.Element {
  const { conversations, activeConversationId, newConversation, openConversation, deleteConversation } = useStore()

  return (
    <aside className="sidebar" data-testid="sidebar">
      <button className="new-chat" onClick={newConversation} data-testid="new-chat">
        + Yeni söhbət
      </button>
      <div className="conv-list">
        {conversations.length === 0 && <div className="empty">Hələ söhbət yoxdur</div>}
        {conversations.map((c) => (
          <div
            key={c.id}
            className={'conv' + (c.id === activeConversationId ? ' active' : '')}
            onClick={() => void openConversation(c.id)}
            data-testid="conv-item"
          >
            <span className="conv-icon">{SEG_ICON[c.segment] ?? '💬'}</span>
            <span className="conv-title">{c.title || 'Adsız'}</span>
            <button
              className="conv-del"
              title="Sil"
              onClick={(e) => {
                e.stopPropagation()
                void deleteConversation(c.id)
              }}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </aside>
  )
}
