import type { AppConfig, ProviderConfig, SegmentId } from '@shared/types'
import { guardedFetch } from './http'
import { getKey } from '../security/keyStore'
import { isBlocked, avgLatency } from './health'

/**
 * Discovers which models a provider currently serves by hitting its live
 * /models endpoint, then picks one for a segment using the config's `prefer`
 * substring hints. No exact model id is compiled into the app — swapping the
 * config swaps the model.
 */

interface ModelCache {
  ts: number
  ids: string[]
}
const cache = new Map<string, ModelCache>()

export function clearModelCache(): void {
  cache.clear()
}

export async function listModels(
  p: ProviderConfig,
  timeoutMs: number,
  ttlMs: number
): Promise<string[]> {
  const cached = cache.get(p.id)
  if (cached && Date.now() - cached.ts < ttlMs) return cached.ids
  if (!p.modelsPath) return []

  const headers: Record<string, string> = { ...(p.extraHeaders ?? {}) }
  const key = await getKey(p.keyRef)
  if (key && p.authScheme === 'Bearer') headers['Authorization'] = `Bearer ${key}`

  const res = await guardedFetch(p.baseUrl + p.modelsPath, { method: 'GET', headers }, timeoutMs)
  if (!res.ok) {
    // Listing failed (e.g. needs a key). Treat as "no models" so we fall back.
    return []
  }
  const body = (await res.json()) as { data?: Array<{ id: string }>; models?: Array<{ id?: string; name?: string }> }
  const ids =
    body.data?.map((m) => m.id) ??
    body.models?.map((m) => m.id ?? m.name ?? '').filter(Boolean) ??
    []
  cache.set(p.id, { ts: Date.now(), ids })
  return ids
}

/**
 * Models that are NOT general chat/coding assistants and must never be selected
 * for a chat turn (they return 200 but useless output). Learned from live probes
 * where a "content-safety" classifier and a video detector were wrongly picked.
 */
const BLOCK =
  /(embed|embedqa|nemoretriever|retriever|rerank|reranker|\bbge\b|guard|nemoguard|safety|moderation|\bpii\b|detector|reward|translate|\briva\b|-ocr|nemotron-parse|nemoretriever-parse|calibration|whisper|\btts\b|\bstt\b|nvclip|deplot|kosmos|-clip|chatqa)/i

const VISION = /(vision|multimodal|\b-?vl\b|vlm|-vl-|neva|phi-3-vision|phi-4-multimodal|cosmos-reason)/i

/** Mainstream instruct/chat families — used as a safe last resort, never junk. */
const FAMILIES =
  /(instruct|chat|deepseek|llama|qwen|glm|kimi|gpt-oss|mistral|mixtral|codestral|nemotron|gemma|hermes|minimax|phi-4|command|granite|solar|yi-|jamba|dbrx|palmyra|sarvam|step-)/i

export interface PickOpts {
  freeOnly?: boolean
  requireVision?: boolean
}

/** Return up to `limit` ranked, de-duplicated model ids for a route. */
export function pickModels(ids: string[], prefer: string[], opts: PickOpts = {}, limit = 3): string[] {
  let pool = ids.filter((id) => !BLOCK.test(id))
  if (opts.freeOnly) pool = pool.filter((id) => id.toLowerCase().includes(':free'))
  if (opts.requireVision) pool = pool.filter((id) => VISION.test(id))

  const out: string[] = []
  const push = (id?: string): void => {
    if (id && !out.includes(id)) out.push(id)
  }
  for (const hint of prefer) {
    const h = hint.toLowerCase()
    push(pool.find((id) => id.toLowerCase().includes(h)))
    if (out.length >= limit) break
  }
  // Safe fallback: a recognised chat family (never a classifier/embedder).
  if (out.length === 0) push(pool.find((id) => FAMILIES.test(id)) ?? (opts.requireVision ? pool[0] : undefined))
  return out.slice(0, limit)
}

/** First ranked model (kept for single-pick callers/tests). */
export function pickModel(ids: string[], prefer: string[], freeOnly?: boolean): string | null {
  return pickModels(ids, prefer, { freeOnly }, 1)[0] ?? null
}

export interface Candidate {
  provider: ProviderConfig
  model: string
  note?: string
}

/**
 * Resolve the ordered list of usable (provider, model) candidates for a segment.
 * A route is included only if the provider currently exposes a matching model.
 * Providers without a stored key are still tried (some allow anonymous /models),
 * but chat.ts will surface a key error if the call itself is rejected.
 */
export async function resolveCandidates(
  cfg: AppConfig,
  segment: Exclude<SegmentId, 'video'>
): Promise<Candidate[]> {
  const routes = cfg.segments[segment].fallback
  const out: Candidate[] = []
  for (const route of routes) {
    const provider = cfg.providers[route.provider]
    if (!provider) continue
    let ids: string[] = []
    try {
      ids = await listModels(provider, cfg.limits.requestTimeoutMs, cfg.limits.modelListTtlMs)
    } catch {
      ids = []
    }
    if (!ids.length) continue
    const requireVision = route.capabilities?.includes('vision')
    const models = pickModels(ids, route.prefer, { freeOnly: provider.freeOnly, requireVision }, 3)
    for (const model of models) out.push({ provider, model, note: route.note })
  }

  // User-added custom providers targeting this segment. `primary` ones go to the
  // FRONT (the user added them to be used), others to the back as extra capacity.
  const customPrimary: Candidate[] = []
  const customFallback: Candidate[] = []
  for (const p of Object.values(cfg.providers)) {
    if (!p.custom || !p.segments?.includes(segment)) continue
    let model = p.modelId
    if (!model) {
      let ids: string[] = []
      try {
        ids = await listModels(p, cfg.limits.requestTimeoutMs, cfg.limits.modelListTtlMs)
      } catch {
        ids = []
      }
      model = pickModels(ids, [], { freeOnly: p.freeOnly }, 1)[0] ?? ids[0]
    }
    if (!model) continue
    ;(p.primary ? customPrimary : customFallback).push({ provider: p, model })
  }
  const merged = [...customPrimary, ...out, ...customFallback]
  out.length = 0
  out.push(...merged)

  // Circuit breaker + latency demotion (stable order within groups):
  //  fast/unknown → chronically slow (avg ≥ 60s "successes" are still bad UX) → blocked.
  const SLOW_MS = 60_000
  const fast: Candidate[] = []
  const slow: Candidate[] = []
  const blocked: Candidate[] = []
  for (const c of out) {
    if (isBlocked(c.provider.id, c.model)) blocked.push(c)
    else if ((avgLatency(c.provider.id, c.model) ?? 0) >= SLOW_MS) slow.push(c)
    else fast.push(c)
  }
  return [...fast, ...slow, ...blocked]
}
