import { useEffect, useState } from 'react'
import { useStore } from '../store'

export function ArtifactPanel(): JSX.Element {
  const { artifact, workspacePath, toast } = useStore()
  const [filename, setFilename] = useState('')
  const [preview, setPreview] = useState(false)

  const isWeb = artifact ? ['html', 'svg', 'xml'].includes(artifact.language.toLowerCase()) : false

  useEffect(() => {
    if (artifact) {
      const ext = extFor(artifact.language)
      setFilename(`artifact-${Date.now()}.${ext}`)
      setPreview(false)
    }
  }, [artifact])

  async function save(): Promise<void> {
    if (!artifact) return
    if (!workspacePath) {
      toast('warn', 'Əvvəlcə işçi qovluq seçin.')
      return
    }
    const res = await window.koda.fs.write(filename, artifact.content)
    if (res.ok) toast('info', `Saxlanıldı: ${res.path}`)
    else toast('error', res.error ?? 'Yazıla bilmədi')
  }

  return (
    <aside className="artifact" data-testid="artifact-panel">
      <div className="artifact-head">
        <span>🧩 Artifact</span>
        {artifact && (
          <div className="artifact-actions">
            {isWeb && (
              <button onClick={() => setPreview((p) => !p)}>{preview ? 'Kod' : 'Önizləmə'}</button>
            )}
            <button
              onClick={() => {
                void navigator.clipboard.writeText(artifact.content)
                toast('info', 'Kopyalandı')
              }}
            >
              Kopyala
            </button>
          </div>
        )}
      </div>

      {!artifact ? (
        <div className="artifact-empty">
          Yaradılan kod / dizayn burada görünəcək.
          <br />
          Assistentdən kod bloku gələndə avtomatik açılır.
        </div>
      ) : (
        <>
          {preview && isWeb ? (
            <iframe
              className="artifact-preview"
              sandbox="allow-scripts"
              srcDoc={artifact.content}
              title="preview"
            />
          ) : (
            <pre className="artifact-code">
              <code>{artifact.content}</code>
            </pre>
          )}
          <div className="artifact-save">
            <input value={filename} onChange={(e) => setFilename(e.target.value)} data-testid="artifact-filename" />
            <button onClick={() => void save()} data-testid="artifact-save">
              💾 Qovluğa yaz
            </button>
          </div>
        </>
      )}
    </aside>
  )
}

function extFor(lang: string): string {
  const map: Record<string, string> = {
    javascript: 'js',
    typescript: 'ts',
    jsx: 'jsx',
    tsx: 'tsx',
    python: 'py',
    html: 'html',
    css: 'css',
    json: 'json',
    bash: 'sh',
    shell: 'sh',
    svg: 'svg',
    markdown: 'md'
  }
  return map[lang.toLowerCase()] ?? 'txt'
}
