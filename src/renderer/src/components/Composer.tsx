import { useCallback, useRef, useState } from 'react'
import { useStore } from '../store'

export function Composer(): JSX.Element {
  const { send, cancel, isStreaming, segment, toast } = useStore()
  const [text, setText] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const submit = useCallback(() => {
    if ((!text.trim() && images.length === 0) || isStreaming) return
    void send(text, images.length ? images : undefined)
    setText('')
    setImages([])
  }, [text, images, isStreaming, send])

  const readFiles = useCallback(
    async (files: FileList) => {
      const texts: string[] = []
      const imgs: string[] = []
      for (const f of Array.from(files).slice(0, 6)) {
        if (f.type.startsWith('image/')) {
          if (f.size > 8_000_000) {
            toast('warn', `${f.name}: şəkil çox böyükdür (>8MB).`)
            continue
          }
          const dataUrl: string = await new Promise((res, rej) => {
            const r = new FileReader()
            r.onload = () => res(String(r.result))
            r.onerror = rej
            r.readAsDataURL(f)
          })
          imgs.push(dataUrl)
        } else if (f.size > 500_000) {
          texts.push(`\n[${f.name}: fayl çox böyükdür, ötürülmədi]`)
        } else {
          try {
            texts.push(`\n\n--- ${f.name} ---\n${await f.text()}`)
          } catch {
            texts.push(`\n[${f.name}: oxunmadı]`)
          }
        }
      }
      if (texts.length) setText((t) => t + texts.join(''))
      if (imgs.length) {
        setImages((prev) => [...prev, ...imgs])
        if (segment !== 'design') toast('info', 'Şəkil əlavə olundu — ən yaxşı nəticə üçün "Dizayn" seqmentini seç.')
      }
    },
    [segment, toast]
  )

  return (
    <div
      className={'composer-wrap' + (dragging ? ' dragover' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (e.dataTransfer.files.length) void readFiles(e.dataTransfer.files)
      }}
    >
      {images.length > 0 && (
        <div className="attach-strip" data-testid="attach-strip">
          {images.map((src, i) => (
            <div className="thumb" key={i}>
              <img src={src} alt={`əlavə ${i + 1}`} />
              <button onClick={() => setImages((p) => p.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
      )}
      <div className="composer" data-testid="composer">
        <button className="attach" title="Fayl/şəkil əlavə et" onClick={() => fileRef.current?.click()}>
          📎
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="image/*,text/*,.js,.ts,.tsx,.py,.json,.md,.css,.html"
          hidden
          onChange={(e) => e.target.files && void readFiles(e.target.files)}
        />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
          placeholder={dragging ? 'Buraxın…' : 'Mesaj yaz… (Enter göndər, Shift+Enter yeni sətir)'}
          rows={1}
          data-testid="composer-input"
        />
        {isStreaming ? (
          <button className="send stop" onClick={() => void cancel()} data-testid="stop-btn">
            ■ Dayandır
          </button>
        ) : (
          <button className="send" onClick={submit} disabled={!text.trim() && images.length === 0} data-testid="send-btn">
            ➤ Göndər
          </button>
        )}
      </div>
    </div>
  )
}
