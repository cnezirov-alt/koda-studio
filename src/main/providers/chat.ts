import type { AppConfig, ChatStreamEvent, OutgoingMessage, SegmentId } from '@shared/types'
import { getKey } from '../security/keyStore'
import {
  guardedFetch,
  withBackoff,
  classifyResponse,
  FatalHttpError,
  RetriableHttpError
} from './http'
import { resolveCandidates, type Candidate } from './registry'
import { outboundSemaphore } from './queue'
import { reportSuccess, reportFailure } from './health'
import { canDispatch, recordRequest, recordTokens } from './rateLimiter'

/** If the stream goes silent for this long, treat the model as dead and fall back. */
const STREAM_IDLE_MS = 45_000
/** Hard cap per response — an endlessly-streaming model must not zombify the turn. */
const STREAM_WALL_MS = 180_000

type Emit = (e: ChatStreamEvent) => void

/** Stream one model. Throws on failure so the caller can fall back. */
/** Convert our messages to the OpenAI-compatible wire format, expanding images to content parts. */
function toWireMessages(messages: OutgoingMessage[]): unknown[] {
  return messages.map((m) => {
    if (m.images && m.images.length) {
      return {
        role: m.role,
        content: [
          ...(m.content ? [{ type: 'text', text: m.content }] : []),
          ...m.images.map((url) => ({ type: 'image_url', image_url: { url } }))
        ]
      }
    }
    return { role: m.role, content: m.content }
  })
}

async function streamOne(
  c: Candidate,
  messages: OutgoingMessage[],
  cfg: AppConfig,
  emit: Emit,
  onDelta: (t: string) => void,
  isCancelled: () => boolean,
  quickFail: boolean
): Promise<string> {
  const key = await getKey(c.provider.keyRef)
  if (!key) throw new FatalHttpError(401, `${c.provider.label}: API açarı təyin edilməyib.`)

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(c.provider.extraHeaders ?? {}),
    Authorization: `Bearer ${key}`
  }
  const url = c.provider.baseUrl + (c.provider.chatPath ?? '/chat/completions')
  const payload = JSON.stringify({
    model: c.model,
    messages: toWireMessages(messages),
    stream: true,
    temperature: 0.5, // moderate: creative enough for chat, stable for AZ grammar
    max_tokens: 4096
  })

  // Fast-fail with ONE quick retry: a transient 429/5xx shouldn't cost a model
  // switch, but we still refuse to sit in long backoff while alternatives exist.
  const backoffCfg = quickFail
    ? { ...cfg.limits.backoff, maxRetries: 1, initialMs: 800 }
    : cfg.limits.backoff

  const res = await withBackoff(
    async () => {
      recordRequest(c.provider.id)
      const r = await guardedFetch(url, { method: 'POST', headers, body: payload }, cfg.limits.requestTimeoutMs)
      if (!r.ok) classifyResponse(r.status, r.headers.get('retry-after'))
      return r
    },
    backoffCfg,
    (attempt, delayMs, reason) => {
      console.warn(`[chat] ${c.provider.id} keçici xəta (${reason}); ${attempt}. cəhd ${delayMs}ms sonra`)
      emit({
        type: 'fallback',
        from: `${c.provider.label}/${c.model}`,
        to: `${c.provider.label}/${c.model}`,
        reason: `Rate limit / keçici xəta — ${Math.round(delayMs / 1000)}s sonra yenidən cəhd (${attempt}).`
      })
    }
  )

  if (!res.body) throw new FatalHttpError(502, 'Boş cavab (stream yoxdur).')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  const wallStart = Date.now()
  for (;;) {
    if (isCancelled()) {
      await reader.cancel().catch(() => undefined)
      return full
    }
    if (Date.now() - wallStart > STREAM_WALL_MS) {
      await reader.cancel().catch(() => undefined)
      if (full) return full // keep what we already showed the user
      throw new FatalHttpError(408, 'Cavab vaxt limitini keçdi.')
    }
    // Guard against a stream that goes silent mid-response.
    let idleTimer: ReturnType<typeof setTimeout> | undefined
    const chunk = await Promise.race([
      reader.read(),
      new Promise<never>((_, rej) => {
        idleTimer = setTimeout(() => rej(new RetriableHttpError(408)), STREAM_IDLE_MS)
      })
    ]).finally(() => clearTimeout(idleTimer))
    const { done, value } = chunk
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const t = line.trim()
      if (!t.startsWith('data:')) continue
      const data = t.slice(5).trim()
      if (data === '[DONE]') return full
      try {
        const json = JSON.parse(data)
        const delta: string | undefined = json.choices?.[0]?.delta?.content
        if (delta) {
          full += delta
          onDelta(delta)
        }
      } catch {
        /* ignore keep-alive / partial lines */
      }
    }
  }
  if (!full) throw new FatalHttpError(502, 'Model boş cavab qaytardı.')
  return full
}

/**
 * Run a chat turn for a segment, walking the fallback chain until one model
 * succeeds. Streams deltas via `emit`. Returns the model/provider that answered,
 * or null if the whole chain failed.
 */
export async function streamChat(
  cfg: AppConfig,
  segment: Exclude<SegmentId, 'video'>,
  messages: OutgoingMessage[],
  emit: Emit,
  isCancelled: () => boolean = () => false
): Promise<{ provider: string; model: string; text: string } | null> {
  const candidates = await resolveCandidates(cfg, segment)
  if (!candidates.length) {
    emit({
      type: 'error',
      message:
        'Bu seqment üçün uyğun model tapılmadı. Settings-də API açarı əlavə edin və ya konfiqi yoxlayın.',
      code: 'NO_MODEL'
    })
    return null
  }

  const release = await outboundSemaphore().acquire()
  const attempts: string[] = []
  try {
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i]
      // Proactive: don't burn a request on a provider whose local budget is spent.
      if (!canDispatch(c.provider.id)) {
        attempts.push(`${c.provider.id}/${c.model}: yerli limit pəncərəsi dolub (60s)`)
        continue
      }
      const prev = i > 0 ? candidates[i - 1] : null
      if (prev) {
        const why = attempts.length ? ` (${attempts[attempts.length - 1].split(': ').slice(1).join(': ')})` : ''
        emit({
          type: 'fallback',
          from: `${prev.provider.label}/${prev.model}`,
          to: `${c.provider.label}/${c.model}`,
          reason: `Əvvəlki model cavab vermədi${why} — alternativ modelə keçilir.`
        })
      }
      emit({
        type: 'model',
        info: {
          segment,
          provider: c.provider.id,
          providerLabel: c.provider.label,
          model: c.model,
          usedFallback: i > 0,
          attemptedRoutes: i + 1,
          note: c.note
        }
      })
      const t0 = Date.now()
      try {
        const text = await streamOne(
          c,
          messages,
          cfg,
          emit,
          (delta) => emit({ type: 'delta', text: delta }),
          isCancelled,
          i < candidates.length - 1
        )
        reportSuccess(c.provider.id, c.model, Date.now() - t0)
        recordTokens(c.provider.id, text.length / 4)
        emit({ type: 'done', fullText: text, model: c.model, provider: c.provider.id })
        return { provider: c.provider.id, model: c.model, text }
      } catch (err) {
        const msg = (err as Error).message
        reportFailure(c.provider.id, c.model)
        attempts.push(`${c.provider.id}/${c.model}: ${msg}`)
        if (i === candidates.length - 1) {
          emit({ type: 'error', message: `Bütün modellər uğursuz oldu:\n${attempts.join('\n')}` })
          return null
        }
        // else loop continues -> next candidate
      }
    }
    // Reachable when every candidate was skipped by the local rate limiter.
    emit({
      type: 'error',
      message: `Bütün provayderlər hazırda limitdədir — bir az sonra yenidən cəhd et.\n${attempts.join('\n')}`,
      code: 'ALL_LIMITED'
    })
    return null
  } finally {
    release()
  }
}
