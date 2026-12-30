import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import type { UiMessage } from '../store'

/**
 * Memoised: during streaming only the last (changing) bubble re-renders.
 * While a message is still streaming we render PLAIN text — running the full
 * markdown + syntax-highlight pipeline on every update froze the UI on long
 * replies. The finished message is rendered as markdown exactly once.
 */
export const MessageBubble = memo(function MessageBubble({ m }: { m: UiMessage }): JSX.Element {
  const cls = 'msg ' + m.role + (m.error ? ' error' : '')
  return (
    <div className={cls} data-testid={`msg-${m.role}`}>
      <div className="msg-role">{m.role === 'user' ? 'Sən' : m.role === 'assistant' ? 'Assistent' : 'Sistem'}</div>
      {m.images && m.images.length > 0 && (
        <div className="msg-images">
          {m.images.map((src, i) => (
            <img key={i} src={src} alt={`əlavə ${i + 1}`} />
          ))}
        </div>
      )}
      {m.toolActivity && m.toolActivity.length > 0 && (
        <div className="tool-activity">
          {m.toolActivity.map((t, i) => (
            <div key={i} className={'tool-line' + (t.ok === false ? ' fail' : '')}>
              {t.summary}
            </div>
          ))}
        </div>
      )}
      <div className="msg-body">
        {m.role === 'assistant' ? (
          m.pending ? (
            <div className="plain streaming">{m.content}</div>
          ) : (
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
              {m.content}
            </ReactMarkdown>
          )
        ) : (
          <div className="plain">{m.content}</div>
        )}
        {m.pending && <span className="caret">▍</span>}
      </div>
      {m.model && (
        <div className="msg-meta">
          {m.provider} · {m.model}
        </div>
      )}
    </div>
  )
})
