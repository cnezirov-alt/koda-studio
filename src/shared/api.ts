import type {
  ActiveModelInfo,
  AppConfig,
  ChatMessage,
  ChatStreamEvent,
  Conversation,
  FsOpResult,
  OpLogEntry,
  OutgoingMessage,
  SegmentId,
  StoredMessage,
  VideoGenEvent,
  VideoRouting
} from './types'

export interface AppInfo {
  branding: { name: string; tagline: string; version: string; accent: string }
  electron: string
  node: string
  chrome: string
  historyBackend: string
  encryptionAvailable: boolean
  platform: string
}

export interface DirEntry {
  name: string
  path: string
  isDir: boolean
  size: number
}

export interface ChatEventPayload {
  requestId: string
  event: ChatStreamEvent
}

/** The surface exposed to the renderer via contextBridge as `window.koda`. */
export interface KodaApi {
  appInfo(): Promise<AppInfo>
  getConfig(): Promise<AppConfig>
  setConfigOverride(patch: unknown): Promise<AppConfig>
  openExternal(url: string): Promise<boolean>
  openPath(path: string): Promise<boolean>

  pickWorkspace(): Promise<{ path: string | null }>
  getWorkspace(): Promise<{ path: string | null }>

  fs: {
    list(path?: string): Promise<DirEntry[]>
    read(path: string): Promise<string>
    write(path: string, content: string): Promise<FsOpResult>
    writeMany(files: Array<{ path: string; content: string }>): Promise<FsOpResult>
    delete(path: string): Promise<FsOpResult>
  }

  oplog: {
    list(): Promise<OpLogEntry[]>
    undo(id: string): Promise<boolean>
  }

  keys: {
    status(): Promise<Record<string, boolean>>
    set(provider: string, value: string): Promise<void>
    delete(provider: string): Promise<void>
  }

  providers: {
    addCustom(input: {
      label: string
      baseUrl: string
      apiKey: string
      modelId?: string
      segments: SegmentId[]
      primary?: boolean
    }): Promise<{ ok: boolean; id: string; config: AppConfig }>
    removeCustom(id: string): Promise<{ ok: boolean; config: AppConfig }>
  }

  autoApprove: {
    get(): Promise<boolean>
    set(v: boolean): Promise<boolean>
  }

  history: {
    list(): Promise<Conversation[]>
    create(segment: SegmentId, title: string): Promise<Conversation>
    rename(id: string, title: string): Promise<void>
    delete(id: string): Promise<void>
    messages(conversationId: string): Promise<StoredMessage[]>
    addMessage(m: {
      conversationId: string
      role: ChatMessage['role']
      content: string
      model?: string
      provider?: string
    }): Promise<StoredMessage>
  }

  orchestration: {
    usage(): Promise<{
      enabled: boolean
      usage: Array<{
        provider: string
        rpmUsed: number
        rpmLimit: number | null
        tpmUsed: number
        tpmLimit: number | null
      }>
    }>
  }

  video: {
    routing(): Promise<VideoRouting>
    generate(a: { requestId: string; provider: string; prompt: string }): Promise<boolean>
    cancel(requestId: string): Promise<boolean>
    onEvent(cb: (p: { requestId: string; event: VideoGenEvent }) => void): () => void
  }
  shell: {
    run(command: string): Promise<{
      ok: boolean
      code: number | null
      stdout: string
      stderr: string
      error?: string
      cancelled?: boolean
    }>
  }
  connection: { status(): Promise<{ online: boolean }> }

  chat: {
    send(a: {
      requestId: string
      segment: Exclude<SegmentId, 'video'>
      messages: OutgoingMessage[]
    }): Promise<{ provider: string; model: string; text: string } | null>
    cancel(requestId: string): Promise<boolean>
    onEvent(cb: (p: ChatEventPayload) => void): () => void
  }

  onConnectionChange(cb: (s: { online: boolean }) => void): () => void
}

export type { ActiveModelInfo }
