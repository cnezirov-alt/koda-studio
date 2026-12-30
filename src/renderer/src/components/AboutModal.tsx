import { useStore } from '../store'

const LICENSES: Array<{ name: string; license: string }> = [
  { name: 'Koda Studio (bu tətbiq)', license: 'MIT' },
  { name: 'Llama ailəsi (Meta)', license: 'Llama Community License' },
  { name: 'GLM ailəsi (Zhipu)', license: 'MIT / Apache-2.0 (versiyaya görə)' },
  { name: 'Qwen ailəsi (Alibaba)', license: 'Apache-2.0 / Tongyi Qianwen License' },
  { name: 'DeepSeek ailəsi', license: 'MIT / DeepSeek License' },
  { name: 'Kimi K2 (Moonshot)', license: 'Modified MIT' },
  { name: 'GPT-OSS (OpenAI)', license: 'Apache-2.0' },
  { name: 'Wan / CogVideoX (video)', license: 'Apache-2.0' }
]

export function AboutModal(): JSX.Element {
  const { appInfo, toggleAbout } = useStore()

  return (
    <div className="modal-backdrop" onClick={() => toggleAbout(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="about-modal">
        <div className="modal-head">
          <h2>ⓘ Haqqında</h2>
          <button className="icon-btn" onClick={() => toggleAbout(false)}>✕</button>
        </div>

        <p>
          <b>Koda Studio</b> — pulsuz/açıq modellərlə işləyən yerli AI iş stansiyası (söhbət, kod, dizayn, video).
        </p>

        <div className="privacy-warning">
          🔒 Pulsuz API-lər göndərilən mesajları qeydə ala bilər — məxfi məlumat daxil etməyin.
        </div>

        <div className="tm-note muted small">
          Bu tətbiq müstəqildir və Anthropic ilə əlaqəli deyil. "Claude" adı/loqosu istifadə olunmur.
        </div>

        <h3>Model lisenziyaları</h3>
        <table className="license-table">
          <tbody>
            {LICENSES.map((l) => (
              <tr key={l.name}>
                <td>{l.name}</td>
                <td className="muted">{l.license}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Qeyd: konkret model canlı seçildiyi üçün faktiki lisenziya işlədilən modeldən asılıdır. Provayderin
          şərtlərini yoxlayın.
        </p>

        {appInfo && (
          <div className="versions muted small">
            Electron {appInfo.electron} · Node {appInfo.node} · Chrome {appInfo.chrome} · tarixçə:{' '}
            {appInfo.historyBackend}
          </div>
        )}
      </div>
    </div>
  )
}
