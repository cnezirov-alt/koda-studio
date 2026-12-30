import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import type { VideoGenEvent } from '@shared/types'

export function VideoPanel(): JSX.Element {
  const { videoRouting, loadVideoRouting, toggleSettings, toast } = useStore()
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [statusLog, setStatusLog] = useState<string[]>([])
  const [result, setResult] = useState<{ path?: string; url?: string; watermark: boolean } | null>(null)
  const reqRef = useRef<string | null>(null)

  useEffect(() => {
    if (!videoRouting) void loadVideoRouting()
  }, [videoRouting, loadVideoRouting])

  useEffect(() => {
    const off = window.koda.video.onEvent(({ requestId, event }) => {
      if (requestId !== reqRef.current) return
      const e = event as VideoGenEvent
      if (e.type === 'status') setStatusLog((l) => [...l, e.message])
      else if (e.type === 'done') {
        setBusy(false)
        setResult({ path: e.path, url: e.url, watermark: e.watermark })
        setStatusLog((l) => [...l, '✓ Hazır'])
      } else if (e.type === 'error') {
        setBusy(false)
        setStatusLog((l) => [...l, '✗ ' + e.message])
        toast('error', e.message)
      }
    })
    return off
  }, [toast])

  if (!videoRouting) return <div className="video-panel">GPU yoxlanılır…</div>

  const modeLabel =
    videoRouting.mode === 'self-host' ? 'Lokal (self-host)' : videoRouting.mode === 'cloud' ? 'Cloud API' : 'Hazır deyil'
  const canGenerate = videoRouting.mode === 'cloud' && videoRouting.provider

  async function generate(): Promise<void> {
    if (!prompt.trim() || !videoRouting?.provider) return
    const requestId = crypto.randomUUID()
    reqRef.current = requestId
    setBusy(true)
    setResult(null)
    setStatusLog(['İş göndərilir…'])
    await window.koda.video.generate({ requestId, provider: videoRouting.provider, prompt: prompt.trim() })
  }

  return (
    <div className="video-panel" data-testid="video-panel">
      <h1>🎬 Video yaradıcısı</h1>

      <div className={'route-card ' + videoRouting.mode}>
        <div className="route-mode">Seçilən yol: <b>{modeLabel}</b></div>
        <p className="muted">{videoRouting.reason}</p>
        {videoRouting.gpu && (
          <p className="gpu">GPU: {videoRouting.gpu.model} — {Math.round(videoRouting.gpu.vramMb / 1024)} GB VRAM</p>
        )}
        {videoRouting.watermark && (
          <div className="warn-badge">
            ⚠️ Su nişanı (watermark) və/və ya gündəlik limit tətbiq oluna bilər. Bu <b>tam pulsuz/limitsiz deyil</b>.
          </div>
        )}
        <div className="route-instructions">{videoRouting.instructions}</div>
        {videoRouting.mode !== 'self-host' && !canGenerate && (
          <button className="primary" onClick={() => toggleSettings(true)}>Settings-də video açarını əlavə et</button>
        )}
      </div>

      {canGenerate && (
        <div className="video-gen">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Video təsviri yaz… (məs. 'Dənizdə gün batımı, dalğalar, kinematik')"
            rows={3}
            data-testid="video-prompt"
          />
          <button className="primary" disabled={busy || !prompt.trim()} onClick={() => void generate()} data-testid="video-generate">
            {busy ? '⏳ Render olunur…' : '▶ Video yarat'}
          </button>
        </div>
      )}

      {statusLog.length > 0 && (
        <div className="video-status">
          {statusLog.map((s, i) => (
            <div key={i} className="status-line">{s}</div>
          ))}
        </div>
      )}

      {result && (
        <div className="video-result">
          {result.path ? (
            <>
              <div>💾 Saxlanıldı: <code>{result.path}</code></div>
              <button className="primary" onClick={() => void window.koda.openPath(result.path!)}>Faylı aç</button>
            </>
          ) : result.url ? (
            <div>🔗 Nəticə URL: <code>{result.url}</code></div>
          ) : null}
          {result.watermark && <div className="muted small">Qeyd: video provayder su nişanı daşıya bilər.</div>}
        </div>
      )}

      <div className="video-note muted">
        Video generasiyası provayder krediti tələb edir və bir neçə dəqiqə çəkə bilər. Nəticə işçi qovluğa MP4 kimi
        saxlanılır.
      </div>
    </div>
  )
}
