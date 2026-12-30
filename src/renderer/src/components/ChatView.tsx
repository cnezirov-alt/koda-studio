import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { MessageBubble } from './MessageBubble'

export function ChatView(): JSX.Element {
  const { messages, segment, activeModel, fallbackReason } = useStore()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  // Follow the stream only while the user is already near the bottom. If they
  // scroll up to read something, we must NOT yank them back down.
  const [stick, setStick] = useState(true)

  const onScroll = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 120)
  }, [])

  useEffect(() => {
    if (stick) endRef.current?.scrollIntoView({ behavior: 'auto' })
  }, [messages, stick])

  const jumpDown = useCallback(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
    setStick(true)
  }, [])

  return (
    <div className="chat-wrap">
      <div className="chat" ref={scrollerRef} onScroll={onScroll} data-testid="chat-view">
        {messages.length === 0 ? (
          <Welcome segment={segment} />
        ) : (
          messages.map((m, i) => <MessageBubble key={i} m={m} />)
        )}
        {activeModel?.usedFallback && (
          <div className="fallback-banner">
            {fallbackReason
              ? `${fallbackReason} → indi ${activeModel.providerLabel} / ${activeModel.model} davam edir.`
              : `İlkin model cavab vermədi — indi ${activeModel.providerLabel} / ${activeModel.model} istifadə olunur.`}
          </div>
        )}
        <div ref={endRef} />
      </div>
      {!stick && (
        <button className="jump-down" onClick={jumpDown} title="Ən aşağıya keç" data-testid="jump-down">
          ↓
        </button>
      )}
    </div>
  )
}

function Welcome({ segment }: { segment: string }): JSX.Element {
  const hints: Record<string, string[]> = {
    chat: ['Bugünkü xəbərləri qısaca izah et', 'Bu mətni redaktə et', 'Azərbaycan tarixindən bir sual'],
    coding: ['React ilə todo tətbiqi yaz', 'Bu funksiyada xətanı tap', 'Python skriptini izah et'],
    design: ['Şəkildən HTML/CSS düzəlt', 'Modern login səhifəsi dizayn et', 'Bu UI-ni responsive et']
  }
  return (
    <div className="welcome">
      <h1>Nə üzərində işləyək?</h1>
      <p className="muted">Seqment: {segment}. Aşağıda yaz və Enter ilə göndər.</p>
      <ul className="hints">
        {(hints[segment] ?? hints.chat).map((h) => (
          <li key={h}>{h}</li>
        ))}
      </ul>
    </div>
  )
}
