/** Types shared across main, preload and renderer processes. */

export type SegmentId = 'chat' | 'coding' | 'design' | 'video'

export interface ProviderConfig {
  id: string
  label: string
  kind: 'openai-compatible' | 'video-cloud'
  baseUrl: string
  modelsPath?: string
  chatPath?: string
  authScheme?: 'Bearer'
  keyRef: string
  keyPageUrl: string
  keyInstructions: string
  allowedDomains: string[]
  freeOnly?: boolean
  watermark?: boolean
  extraHeaders?: Record<string, string>
  /** User-added provider (via Settings). Distinguishes it from bundled ones. */
  custom?: boolean
  /** Which segments a custom provider participates in. */
  segments?: SegmentId[]
  /** Explicit model id for a custom provider (skips /models discovery). */
  modelId?: string
  /** Custom provider tried before bundled ones when true. */
  primary?: boolean
}

export interface SegmentRoute {
  provider: string
  prefer: string[]
  capabilities?: string[]
  note?: string
}

export interface AppConfig {
  app: { name: string; tagline: string }
  orchestration?: {
    enabled: boolean
    strategy: 'sequential-failover'
    providers?: Record<string, { rpm?: number; tpm?: number }>
  }
  limits: {
    maxConcurrentRequests: number
    requestTimeoutMs: number
    modelListTtlMs: number
    backoff: { initialMs: number; maxMs: number; factor: number; maxRetries: number }
  }
  providers: Record<string, ProviderConfig>
  segments: {
    chat: { label: string; fallback: SegmentRoute[] }
    coding: { label: string; fallback: SegmentRoute[] }
    design: { label: string; fallback: SegmentRoute[] }
    video: {
      label: string
      selfHost: { prefer: string[]; minVramGb: number; note: string }
      cloud: Array<{ provider: string; note: string }>
    }
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** A message that may carry image attachments (data URLs) for vision models. */
export interface OutgoingMessage extends ChatMessage {
  images?: string[]
}

export interface Conversation {
  id: string
  title: string
  segment: SegmentId
  createdAt: number
  updatedAt: number
}

export interface StoredMessage {
  id: string
  conversationId: string
  role: ChatMessage['role']
  content: string
  model?: string
  provider?: string
  createdAt: number
}

/** What the renderer sees about which model is currently serving a segment. */
export interface ActiveModelInfo {
  segment: SegmentId
  provider: string
  providerLabel: string
  model: string
  usedFallback: boolean
  attemptedRoutes: number
  note?: string
}

export interface ConnectionState {
  online: boolean
  message?: string
}

/** Streaming chat events pushed from main -> renderer over IPC. */
export type ChatStreamEvent =
  | { type: 'model'; info: ActiveModelInfo }
  | { type: 'delta'; text: string }
  | { type: 'fallback'; from: string; to: string; reason: string }
  | { type: 'tool'; name: string; summary: string; ok?: boolean }
  | { type: 'done'; fullText: string; model: string; provider: string }
  | { type: 'error'; message: string; code?: string }

export interface KeyStatus {
  provider: string
  hasKey: boolean
}

/** Result of a sandboxed filesystem op that may require user confirmation. */
export interface FsOpResult {
  ok: boolean
  path?: string
  error?: string
  requiresConfirm?: boolean
  affected?: string[]
}

export interface GpuInfo {
  vendor: string
  model: string
  vramMb: number
}

export type VideoGenEvent =
  | { type: 'status'; message: string }
  | { type: 'done'; path?: string; url?: string; watermark: boolean; provider: string }
  | { type: 'error'; message: string }

export interface VideoRouting {
  mode: 'self-host' | 'cloud' | 'unavailable'
  reason: string
  gpu?: GpuInfo
  provider?: string
  watermark?: boolean
  instructions: string
}

/** Log entry for reversible file operations (undo / .bak). */
export interface OpLogEntry {
  id: string
  ts: number
  op: 'write' | 'delete' | 'rename'
  path: string
  backupPath?: string
  restorable: boolean
}
