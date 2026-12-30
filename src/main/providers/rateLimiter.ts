/**
 * Proactive per-provider rate limiter (sliding 60s window). Until now the app
 * only REACTED to 429s (burning a request + retry each time); this tracks local
 * request/token usage so a provider close to its configured budget is skipped
 * BEFORE the doomed request is sent. Works alongside model-health.json: health
 * handles broken/slow models, this handles quota pressure.
 *
 * Limits are config-driven (`orchestration.providers.<id>.rpm/tpm`) and are
 * intentionally conservative estimates — providers rarely publish exact free
 * tier numbers. Token counts are chars/4 approximations.
 */

export interface ProviderLimit {
  rpm?: number
  tpm?: number
}

interface Usage {
  requests: number[] // timestamps (ms)
  tokens: Array<{ t: number; n: number }>
}

const WINDOW_MS = 60_000

let limits: Record<string, ProviderLimit> = {}
let enabled = false
const usage = new Map<string, Usage>()

export function configureLimits(cfg: { enabled?: boolean; providers?: Record<string, ProviderLimit> } | undefined): void {
  enabled = Boolean(cfg?.enabled)
  limits = cfg?.providers ?? {}
}

function bucket(id: string): Usage {
  let u = usage.get(id)
  if (!u) {
    u = { requests: [], tokens: [] }
    usage.set(id, u)
  }
  return u
}

function prune(u: Usage): void {
  const cutoff = Date.now() - WINDOW_MS
  while (u.requests.length && u.requests[0] < cutoff) u.requests.shift()
  while (u.tokens.length && u.tokens[0].t < cutoff) u.tokens.shift()
}

/** May we send a request to this provider right now? Unknown/unlimited providers always pass. */
export function canDispatch(providerId: string): boolean {
  if (!enabled) return true
  const lim = limits[providerId]
  if (!lim) return true
  const u = bucket(providerId)
  prune(u)
  if (lim.rpm && u.requests.length >= lim.rpm) return false
  if (lim.tpm) {
    const used = u.tokens.reduce((s, x) => s + x.n, 0)
    if (used >= lim.tpm) return false
  }
  return true
}

export function recordRequest(providerId: string): void {
  if (!enabled) return
  const u = bucket(providerId)
  prune(u)
  u.requests.push(Date.now())
}

/** Approximate: callers pass chars/4. */
export function recordTokens(providerId: string, n: number): void {
  if (!enabled || n <= 0) return
  const u = bucket(providerId)
  prune(u)
  u.tokens.push({ t: Date.now(), n: Math.round(n) })
}

export interface UsageSnapshot {
  provider: string
  rpmUsed: number
  rpmLimit: number | null
  tpmUsed: number
  tpmLimit: number | null
}

/** For the Settings UI: current 60s-window usage per configured provider. */
export function usageSnapshot(): UsageSnapshot[] {
  const ids = new Set<string>([...Object.keys(limits), ...usage.keys()])
  const out: UsageSnapshot[] = []
  for (const id of ids) {
    const u = bucket(id)
    prune(u)
    out.push({
      provider: id,
      rpmUsed: u.requests.length,
      rpmLimit: limits[id]?.rpm ?? null,
      tpmUsed: u.tokens.reduce((s, x) => s + x.n, 0),
      tpmLimit: limits[id]?.tpm ?? null
    })
  }
  return out.sort((a, b) => a.provider.localeCompare(b.provider))
}

export function orchestrationEnabled(): boolean {
  return enabled
}
