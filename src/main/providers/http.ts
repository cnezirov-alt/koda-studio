import { assertAllowedUrl } from '../net/allowlist'

/** Low-level HTTP used by every provider. Enforces the domain allowlist and a hard timeout. */
export async function guardedFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  assertAllowedUrl(url)
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(t)
  }
}

export interface BackoffCfg {
  initialMs: number
  maxMs: number
  factor: number
  maxRetries: number
}

export class RateLimitError extends Error {
  constructor(public retryAfterMs?: number) {
    super('Rate limit (429).')
    this.name = 'RateLimitError'
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Retry a request with exponential backoff. Retries only transient failures:
 * 429 and 5xx. 4xx (except 429) and 404 bubble up immediately so the caller
 * can fall back to the next model instead of wasting retries.
 */
export async function withBackoff<T>(
  fn: () => Promise<T>,
  cfg: BackoffCfg,
  onRetry?: (attempt: number, delayMs: number, reason: string) => void
): Promise<T> {
  let delay = cfg.initialMs
  let lastErr: unknown
  for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      const retriable = err instanceof RateLimitError || (err as Error).name === 'RetriableHttpError'
      if (!retriable || attempt === cfg.maxRetries) throw err
      const wait =
        err instanceof RateLimitError && err.retryAfterMs
          ? Math.min(err.retryAfterMs, cfg.maxMs)
          : delay
      onRetry?.(attempt + 1, wait, (err as Error).message)
      await sleep(wait)
      delay = Math.min(delay * cfg.factor, cfg.maxMs)
    }
  }
  throw lastErr
}

export class RetriableHttpError extends Error {
  constructor(public status: number) {
    super(`Keçici HTTP xətası: ${status}`)
    this.name = 'RetriableHttpError'
  }
}

export class FatalHttpError extends Error {
  constructor(public status: number, msg: string) {
    super(msg)
    this.name = 'FatalHttpError'
  }
}

/** Classify a non-OK response into retriable vs fatal (for fallback). */
export function classifyResponse(status: number, retryAfter?: string | null): never {
  if (status === 429) {
    const secs = retryAfter ? Number(retryAfter) : NaN
    throw new RateLimitError(Number.isFinite(secs) ? secs * 1000 : undefined)
  }
  if (status >= 500) throw new RetriableHttpError(status)
  throw new FatalHttpError(status, `HTTP ${status}`)
}
