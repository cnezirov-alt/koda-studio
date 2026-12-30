import { useEffect, useState } from 'react'
import { useStore } from '../store'

interface UsageRow {
  provider: string
  rpmUsed: number
  rpmLimit: number | null
  tpmUsed: number
  tpmLimit: number | null
}

const EMPTY_CUSTOM = { label: '', baseUrl: '', apiKey: '', modelId: '', chat: true, coding: true, design: false, primary: true }

export function SettingsModal(): JSX.Element {
  const { config, keyStatus, appInfo, autoApprove, setAutoApprove, setKey, deleteKey, toggleSettings, addCustomProvider, removeCustomProvider } =
    useStore()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [usage, setUsage] = useState<{ enabled: boolean; usage: UsageRow[] } | null>(null)
  const [custom, setCustom] = useState({ ...EMPTY_CUSTOM })
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    let live = true
    const load = (): void => {
      void window.koda.orchestration.usage().then((u) => {
        if (live) setUsage(u)
      })
    }
    load()
    const t = setInterval(load, 2000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])

  if (!config) return <></>

  return (
    <div className="modal-backdrop" onClick={() => toggleSettings(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="settings-modal">
        <div className="modal-head">
          <h2>⚙ Tənzimləmələr</h2>
          <button className="icon-btn" onClick={() => toggleSettings(false)}>✕</button>
        </div>

        <div className="privacy-warning">
          🔒 <b>Məxfilik:</b> Pulsuz API-lər vasitəsilə göndərilən mesajlar provayder tərəfindən modellərin
          təkmilləşdirilməsi üçün qeydə alına bilər. <b>Məxfi/həssas məlumat daxil etməyin.</b>
        </div>

        {appInfo && !appInfo.encryptionAvailable && (
          <div className="privacy-warning warn">
            ⚠️ OS şifrələməsi (safeStorage) əlçatan deyil — açarlar təhlükəsiz saxlanıla bilməz. Bu maşında açar saxlamayın.
          </div>
        )}

        <h3>API açarları</h3>
        <p className="muted small">
          Açarlar bu maşında OS keychain (Windows DPAPI) ilə şifrələnir. Kodda/repo-da saxlanmır.
        </p>

        {Object.values(config.providers).map((p) => {
          const has = keyStatus[p.keyRef]
          return (
            <div className="key-row" key={p.id} data-testid={`key-${p.keyRef}`}>
              <div className="key-head">
                <span className="key-label">
                  {p.label} {p.custom && <span className="custom-tag">custom</span>}
                </span>
                <span className={'key-badge ' + (has ? 'set' : 'unset')}>{has ? '✓ təyin olunub' : 'təyin olunmayıb'}</span>
              </div>
              <div className="key-hint muted small">
                {p.custom ? `${p.baseUrl}${p.modelId ? ' · model: ' + p.modelId : ''} · seqmentlər: ${(p.segments ?? []).join(', ')}` : p.keyInstructions}
              </div>
              <div className="key-controls">
                <input
                  type="password"
                  placeholder={has ? '•••••• (dəyişmək üçün yeni açar)' : 'API açarını yapışdır'}
                  value={drafts[p.keyRef] ?? ''}
                  onChange={(e) => setDrafts((d) => ({ ...d, [p.keyRef]: e.target.value }))}
                  data-testid={`key-input-${p.keyRef}`}
                />
                <button
                  onClick={async () => {
                    const v = drafts[p.keyRef]
                    if (!v) return
                    await setKey(p.keyRef, v)
                    setDrafts((d) => ({ ...d, [p.keyRef]: '' }))
                  }}
                  data-testid={`key-save-${p.keyRef}`}
                >
                  Saxla
                </button>
                {has && !p.custom && <button className="ghost" onClick={() => void deleteKey(p.keyRef)}>Açarı sil</button>}
                {p.custom ? (
                  <button className="ghost danger" onClick={() => void removeCustomProvider(p.id)}>
                    Provayderi sil
                  </button>
                ) : (
                  <button className="ghost" onClick={() => void window.koda.openExternal(p.keyPageUrl)}>
                    Açar al ↗
                  </button>
                )}
              </div>
            </div>
          )
        })}

        <h3>Custom provayder əlavə et</h3>
        <p className="muted small">
          İstənilən OpenAI-uyğun provayderi (məs. opencode.ai Zen) əlavə et. URL-ə avtomatik olaraq{' '}
          <code>/models</code> və <code>/chat/completions</code> əlavə olunur. Provayder fallback, sağlamlıq
          reyestri və limit sisteminə avtomatik qoşulur.
        </p>
        <div className="custom-form" data-testid="custom-provider-form">
          <input
            placeholder="Ad (məs. OpenCode Zen)"
            value={custom.label}
            onChange={(e) => setCustom((c) => ({ ...c, label: e.target.value }))}
            data-testid="custom-label"
          />
          <input
            placeholder="Base URL (məs. https://opencode.ai/zen/v1)"
            value={custom.baseUrl}
            onChange={(e) => setCustom((c) => ({ ...c, baseUrl: e.target.value }))}
            data-testid="custom-baseurl"
          />
          <input
            type="password"
            placeholder="API açarı"
            value={custom.apiKey}
            onChange={(e) => setCustom((c) => ({ ...c, apiKey: e.target.value }))}
            data-testid="custom-key"
          />
          <input
            placeholder="Model ID (istəyə bağlı — provayder /models dəstəkləmirsə yaz)"
            value={custom.modelId}
            onChange={(e) => setCustom((c) => ({ ...c, modelId: e.target.value }))}
            data-testid="custom-model"
          />
          <div className="custom-segs">
            <span className="muted small">Seqmentlər:</span>
            {(['chat', 'coding', 'design'] as const).map((s) => (
              <label key={s}>
                <input type="checkbox" checked={custom[s]} onChange={(e) => setCustom((c) => ({ ...c, [s]: e.target.checked }))} /> {s}
              </label>
            ))}
            <label>
              <input type="checkbox" checked={custom.primary} onChange={(e) => setCustom((c) => ({ ...c, primary: e.target.checked }))} /> əsas
              (prioritet)
            </label>
          </div>
          <button
            className="primary"
            disabled={adding || !custom.label.trim() || !custom.baseUrl.trim()}
            data-testid="custom-add"
            onClick={async () => {
              const segments = (['chat', 'coding', 'design'] as const).filter((s) => custom[s])
              if (!segments.length) return
              setAdding(true)
              const ok = await addCustomProvider({
                label: custom.label,
                baseUrl: custom.baseUrl,
                apiKey: custom.apiKey,
                modelId: custom.modelId || undefined,
                segments,
                primary: custom.primary
              })
              setAdding(false)
              if (ok) setCustom({ ...EMPTY_CUSTOM })
            }}
          >
            {adding ? 'Əlavə olunur…' : '+ Provayder əlavə et'}
          </button>
        </div>

        {usage?.enabled && usage.usage.length > 0 && (
          <>
            <h3>Provayder istifadəsi (son 60 saniyə)</h3>
            <p className="muted small">
              Limit-aqreqasiya aktivdir (sequential-failover): büdcəsi dolan provayder avtomatik ötürülür,
              iş digərində kontekst itirilmədən davam edir.
            </p>
            <div className="usage-rows" data-testid="orchestration-usage">
              {usage.usage.map((u) => {
                const pct = u.rpmLimit ? Math.min(100, Math.round((u.rpmUsed / u.rpmLimit) * 100)) : 0
                return (
                  <div className="usage-row" key={u.provider}>
                    <span className="usage-name">{config.providers[u.provider]?.label ?? u.provider}</span>
                    <div className="usage-bar">
                      <div className={'usage-fill' + (pct > 80 ? ' hot' : '')} style={{ width: pct + '%' }} />
                    </div>
                    <span className="usage-nums">
                      {u.rpmUsed}/{u.rpmLimit ?? '∞'} sorğu · {Math.round(u.tpmUsed / 1000)}k/
                      {u.tpmLimit ? Math.round(u.tpmLimit / 1000) + 'k' : '∞'} token
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        )}

        <h3>Təhlükəsizlik</h3>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={autoApprove}
            onChange={(e) => void setAutoApprove(e.target.checked)}
            data-testid="auto-approve"
          />
          <span>
            Avtomatik təsdiq (fayl silmə / kütləvi yazı / terminal əmrləri təsdiq soruşmadan icra olunur).
            <b> Diqqətli ol — default olaraq bağlıdır.</b>
          </span>
        </label>
      </div>
    </div>
  )
}
