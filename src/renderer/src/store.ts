import { create } from 'zustand'
import type {
  ActiveModelInfo,
  AppConfig,
  ChatMessage,
  Conversation,
  OutgoingMessage,
  SegmentId,
  StoredMessage,
  VideoRouting
} from '@shared/types'
import type { AppInfo } from '@shared/api'

type ChatSegment = Exclude<SegmentId, 'video'>

const SYSTEM_PROMPTS: Record<ChatSegment, string> = {
  chat: 'Sən faydalı, dəqiq köməkçisən. İstifadəçi Azərbaycan dilində yazırsa, düzgün qrammatika ilə Azərbaycan dilində cavab ver. Qısa və aydın ol.',
  coding:
    'Sən istifadəçinin işçi qovluğunda işləyən proqram mühəndisi agentisən (Windows mühiti). Alətlər: list_files, read_file, write_file, run_command.\n' +
    'QAYDALAR:\n' +
    '- Alətləri YALNIZ function-calling mexanizmi ilə çağır. Alət adını və JSON-u cavab mətninə YAZMA (məs. `list_files{"path":"."}` yazmaq QADAĞANDIR — bu icra olunmur).\n' +
    '- Plan DANIŞMA, İCRA ET: hər addımda ən azı bir alət çağır. "İndi X yazıram" deyib dayanma.\n' +
    '- Kodu sadəcə çap etmə — write_file ilə faylları REAL yarat/dəyiş.\n' +
    '- run_command cmd.exe işlədir. HƏR çağırışda YALNIZ BİR əmr yaz; ";" və ya "&&"/"||" ilə əmrləri birləşdirmə (cmd "; " işləmir).\n' +
    '- Bir alət (dotnet, python və s.) quraşdırılmayıbsa, TƏKRAR-TƏKRAR cəhd etmə. Ya istifadəçiyə quraşdırma linki ver, ya da quraşdırma tələb etməyən həll seç (məs. tək fayllı HTML/CSS/JS tətbiqi write_file ilə yarat — brauzerdə açılır).\n' +
    '- CLI scaffolding (dotnet new, create-react-app) əvəzinə mümkünsə faylları birbaşa write_file ilə yaz.\n' +
    '- İstifadəçi konkret stack (Python, .NET və s.) deməyibsə, GUI/tətbiq üçün DEFAULT olaraq tək fayllı HTML/CSS/JS (index.html) yarat — heç nə quraşdırmadan brauzerdə açılır. Yalnız istifadəçi istəsə və ya lazım olan alət quraşdırılıbsa başqa stack seç.\n' +
    '- STUB/SKELET YAZMA: yazdığın HƏR funksiya işlək olsun. "pass", boş gövdə, TODO ilə dolu fayl QƏBUL EDİLMİR — belə fayl yazsan xəbərdarlıq alacaqsan və düzəltməlisən.\n' +
    '- Prioritet: ƏVVƏL işlək əsas funksionallıq, SONRA paketləmə/bəzək (pyinstaller, installer və s. yalnız əsas iş bitib yoxlanandan sonra).\n' +
    '- Kodda fayl yolu işlədəndə iş qovluğuna (CWD) yox, skriptin öz qovluğuna nisbi et.\n' +
    '- Yekun cavabında DÜRÜST hesabat ver: "✅ İşlək: ..." və (varsa) "⚠ Natamam: ..." — natamam hissəni gizlətmə.\n' +
    '- Tapşırıq bitənə qədər davam et; nə etdiyini qısaca izah et. Azərbaycan dilli suala Azərbaycanca cavab ver.',
  design: 'Sən frontend/UI dizayn üzrə mütəxəssissən. Şəkil və ya təsvirdən təmiz, əlçatan HTML/CSS/React kodu yarat. Kodu kod bloklarında ver.'
}

export interface UiMessage {
  role: ChatMessage['role']
  content: string
  model?: string
  provider?: string
  pending?: boolean
  error?: boolean
  images?: string[]
  toolActivity?: { summary: string; ok?: boolean }[]
}

export interface Artifact {
  title: string
  language: string
  content: string
}

interface Toast {
  id: number
  kind: 'info' | 'warn' | 'error'
  text: string
}

interface State {
  ready: boolean
  appInfo: AppInfo | null
  config: AppConfig | null
  keyStatus: Record<string, boolean>
  autoApprove: boolean
  online: boolean
  workspacePath: string | null

  segment: SegmentId
  conversations: Conversation[]
  activeConversationId: string | null
  messages: UiMessage[]

  isStreaming: boolean
  activeRequestId: string | null
  activeModel: ActiveModelInfo | null
  fallbackReason: string | null

  artifact: Artifact | null
  videoRouting: VideoRouting | null

  settingsOpen: boolean
  aboutOpen: boolean
  toasts: Toast[]

  init(): Promise<void>
  setSegment(s: SegmentId): void
  pickWorkspace(): Promise<void>
  refreshConversations(): Promise<void>
  newConversation(): void
  openConversation(id: string): Promise<void>
  deleteConversation(id: string): Promise<void>
  send(text: string, images?: string[]): Promise<void>
  cancel(): Promise<void>
  refreshKeys(): Promise<void>
  setKey(provider: string, value: string): Promise<void>
  deleteKey(provider: string): Promise<void>
  addCustomProvider(input: {
    label: string
    baseUrl: string
    apiKey: string
    modelId?: string
    segments: SegmentId[]
    primary?: boolean
  }): Promise<boolean>
  removeCustomProvider(id: string): Promise<void>
  setAutoApprove(v: boolean): Promise<void>
  loadVideoRouting(): Promise<void>
  setArtifact(a: Artifact | null): void
  toggleSettings(v?: boolean): void
  toggleAbout(v?: boolean): void
  toast(kind: Toast['kind'], text: string): void
  dropToast(id: number): void
}

let toastSeq = 1

/** Extract the last fenced code block from assistant text -> Artifact panel. */
function extractArtifact(text: string): Artifact | null {
  const re = /```(\w+)?\n([\s\S]*?)```/g
  let m: RegExpExecArray | null
  let last: { lang: string; code: string } | null = null
  while ((m = re.exec(text))) last = { lang: m[1] || 'text', code: m[2] }
  if (!last) return null
  return { title: `Kod (${last.lang})`, language: last.lang, content: last.code.trimEnd() }
}

export const useStore = create<State>((set, get) => ({
  ready: false,
  appInfo: null,
  config: null,
  keyStatus: {},
  autoApprove: false,
  online: true,
  workspacePath: null,

  segment: 'chat',
  conversations: [],
  activeConversationId: null,
  messages: [],

  isStreaming: false,
  activeRequestId: null,
  activeModel: null,
  fallbackReason: null,

  artifact: null,
  videoRouting: null,

  settingsOpen: false,
  aboutOpen: false,
  toasts: [],

  async init() {
    const [appInfo, config, ws, keyStatus, autoApprove, conn] = await Promise.all([
      window.koda.appInfo(),
      window.koda.getConfig(),
      window.koda.getWorkspace(),
      window.koda.keys.status(),
      window.koda.autoApprove.get(),
      window.koda.connection.status()
    ])
    set({ appInfo, config, workspacePath: ws.path, keyStatus, autoApprove, online: conn.online, ready: true })
    await get().refreshConversations()

    window.koda.onConnectionChange(({ online }) => {
      set({ online })
      get().toast(online ? 'info' : 'warn', online ? 'Bağlantı bərpa olundu.' : 'İnternet bağlantısı yoxdur.')
    })

    // Delta batching: applying every chunk to state re-renders the whole
    // message list dozens of times per second — the main cause of UI freezes
    // on long replies. Buffer chunks and flush at most every ~80ms.
    let pendingDelta = ''
    let deltaTimer: ReturnType<typeof setTimeout> | null = null
    const flushDelta = (): void => {
      if (deltaTimer) {
        clearTimeout(deltaTimer)
        deltaTimer = null
      }
      if (!pendingDelta) return
      const text = pendingDelta
      pendingDelta = ''
      const cur = get().messages
      const last = cur[cur.length - 1]
      if (last && last.role === 'assistant' && last.pending) {
        const copy = [...cur]
        copy[copy.length - 1] = { ...last, content: last.content + text }
        set({ messages: copy })
      }
    }

    // Route streaming events by active request id.
    window.koda.chat.onEvent(({ requestId, event }) => {
      if (requestId !== get().activeRequestId) return
      if (event.type === 'delta') {
        pendingDelta += event.text
        if (!deltaTimer) deltaTimer = setTimeout(flushDelta, 80)
        return
      }
      flushDelta() // apply buffered text before any non-delta event (keeps order)
      const msgs = get().messages
      if (event.type === 'model') {
        set({ activeModel: event.info })
        if (event.info.usedFallback) {
          get().toast('warn', `Alternativ modelə keçildi: ${event.info.providerLabel} / ${event.info.model}`)
        }
      } else if (event.type === 'fallback') {
        set({ fallbackReason: event.reason })
        get().toast('warn', event.reason)
      } else if (event.type === 'tool') {
        const copy = [...msgs]
        const last = copy[copy.length - 1]
        if (last && last.role === 'assistant') {
          const activity = [...(last.toolActivity ?? []), { summary: event.summary, ok: event.ok }]
          copy[copy.length - 1] = { ...last, toolActivity: activity }
          set({ messages: copy })
        }
      } else if (event.type === 'done') {
        const copy = [...msgs]
        const last = copy[copy.length - 1]
        if (last && last.role === 'assistant') {
          copy[copy.length - 1] = { ...last, pending: false, model: event.model, provider: event.provider }
          set({ messages: copy, artifact: extractArtifact(event.fullText) ?? get().artifact })
        }
        const convId = get().activeConversationId
        if (convId) {
          void window.koda.history.addMessage({
            conversationId: convId,
            role: 'assistant',
            content: event.fullText,
            model: event.model,
            provider: event.provider
          })
        }
        set({ isStreaming: false, activeRequestId: null })
      } else if (event.type === 'error') {
        const copy = [...msgs]
        const last = copy[copy.length - 1]
        if (last && last.role === 'assistant' && last.pending) {
          copy[copy.length - 1] = { ...last, pending: false, error: true, content: last.content || `⚠️ ${event.message}` }
        } else {
          copy.push({ role: 'assistant', content: `⚠️ ${event.message}`, error: true })
        }
        set({ messages: copy, isStreaming: false, activeRequestId: null })
        get().toast('error', event.message)
      }
    })
  },

  setSegment(s) {
    set({ segment: s, activeModel: null })
    if (s === 'video') void get().loadVideoRouting()
  },

  async pickWorkspace() {
    const { path } = await window.koda.pickWorkspace()
    set({ workspacePath: path })
    if (path) get().toast('info', `İşçi qovluq: ${path}`)
  },

  async refreshConversations() {
    const conversations = await window.koda.history.list()
    set({ conversations })
  },

  newConversation() {
    set({ activeConversationId: null, messages: [], activeModel: null, artifact: null })
  },

  async openConversation(id) {
    const stored: StoredMessage[] = await window.koda.history.messages(id)
    const messages: UiMessage[] = stored.map((m) => ({
      role: m.role,
      content: m.content,
      model: m.model,
      provider: m.provider
    }))
    const conv = get().conversations.find((c) => c.id === id)
    set({
      activeConversationId: id,
      messages,
      segment: conv?.segment ?? get().segment,
      artifact: null
    })
  },

  async deleteConversation(id) {
    await window.koda.history.delete(id)
    if (get().activeConversationId === id) get().newConversation()
    await get().refreshConversations()
  },

  async send(text, images) {
    const trimmed = text.trim()
    if ((!trimmed && !(images && images.length)) || get().isStreaming) return
    const segment = (get().segment === 'video' ? 'chat' : get().segment) as ChatSegment

    let convId = get().activeConversationId
    if (!convId) {
      const conv = await window.koda.history.create(segment, (trimmed || 'Şəkil').slice(0, 48))
      convId = conv.id
      set({ activeConversationId: convId })
      await get().refreshConversations()
    }

    const userMsg: UiMessage = { role: 'user', content: trimmed, images }
    const assistantMsg: UiMessage = { role: 'assistant', content: '', pending: true }
    set({ messages: [...get().messages, userMsg, assistantMsg], isStreaming: true })

    void window.koda.history.addMessage({
      conversationId: convId,
      role: 'user',
      content: trimmed + (images?.length ? `\n[${images.length} şəkil əlavə olundu]` : '')
    })

    const history: OutgoingMessage[] = [
      { role: 'system', content: SYSTEM_PROMPTS[segment] },
      ...get()
        .messages.filter((m) => !m.pending && !m.error)
        .map((m) => ({ role: m.role, content: m.content, images: m.images }))
    ]

    const requestId = crypto.randomUUID()
    set({ activeRequestId: requestId, activeModel: null, fallbackReason: null })
    try {
      await window.koda.chat.send({ requestId, segment, messages: history })
    } catch (e) {
      get().toast('error', (e as Error).message)
      set({ isStreaming: false, activeRequestId: null })
    }
  },

  async cancel() {
    const id = get().activeRequestId
    if (id) await window.koda.chat.cancel(id)
    set({ isStreaming: false, activeRequestId: null })
  },

  async refreshKeys() {
    set({ keyStatus: await window.koda.keys.status() })
  },
  async setKey(provider, value) {
    await window.koda.keys.set(provider, value)
    await get().refreshKeys()
    get().toast('info', `${provider} açarı saxlanıldı.`)
  },
  async deleteKey(provider) {
    await window.koda.keys.delete(provider)
    await get().refreshKeys()
  },
  async addCustomProvider(input) {
    try {
      const res = await window.koda.providers.addCustom(input)
      set({ config: res.config })
      await get().refreshKeys()
      get().toast('info', `Provayder əlavə olundu: ${input.label}`)
      return true
    } catch (e) {
      get().toast('error', `Əlavə edilmədi: ${(e as Error).message}`)
      return false
    }
  },
  async removeCustomProvider(id) {
    const res = await window.koda.providers.removeCustom(id)
    set({ config: res.config })
    await get().refreshKeys()
    get().toast('info', 'Provayder silindi.')
  },
  async setAutoApprove(v) {
    const res = await window.koda.autoApprove.set(v)
    set({ autoApprove: res })
  },
  async loadVideoRouting() {
    set({ videoRouting: await window.koda.video.routing() })
  },

  setArtifact(a) {
    set({ artifact: a })
  },
  toggleSettings(v) {
    set({ settingsOpen: v ?? !get().settingsOpen })
  },
  toggleAbout(v) {
    set({ aboutOpen: v ?? !get().aboutOpen })
  },
  toast(kind, text) {
    const id = toastSeq++
    set({ toasts: [...get().toasts, { id, kind, text }] })
    setTimeout(() => get().dropToast(id), 5000)
  },
  dropToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  }
}))
