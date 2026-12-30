import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Persistent per-model health registry (circuit breaker). Models that failed
 * repeatedly are pushed to the back of the candidate list for a cooldown
 * period instead of wasting time on every message (e.g. gated kimi-k2.6).
 * Success latency is tracked so routing can prefer consistently fast models.
 */

interface Stat {
  fails: number // consecutive failures
  lastFail: number
  lastOk: number
  avgMs: number
  n: number
}
type Store = Record<string, Stat>

const COOLDOWN_MS = 10 * 60 * 1000
const FAIL_THRESHOLD = 2

let store: Store | null = null

function file(): string {
  return path.join(app.getPath('userData'), 'model-health.json')
}
function load(): Store {
  if (store) return store
  try {
    store = JSON.parse(readFileSync(file(), 'utf8')) as Store
  } catch {
    store = {}
  }
  return store
}
function save(): void {
  try {
    writeFileSync(file(), JSON.stringify(store), 'utf8')
  } catch {
    /* non-fatal */
  }
}
const keyOf = (p: string, m: string): string => `${p}/${m}`

export function reportSuccess(provider: string, model: string, ms: number): void {
  const s = load()
  const st = s[keyOf(provider, model)] ?? { fails: 0, lastFail: 0, lastOk: 0, avgMs: 0, n: 0 }
  st.fails = 0
  st.lastOk = Date.now()
  st.avgMs = st.n > 0 ? Math.round((st.avgMs * st.n + ms) / (st.n + 1)) : ms
  st.n = Math.min(st.n + 1, 50) // cap so old runs don't dominate forever
  s[keyOf(provider, model)] = st
  save()
}

export function reportFailure(provider: string, model: string): void {
  const s = load()
  const st = s[keyOf(provider, model)] ?? { fails: 0, lastFail: 0, lastOk: 0, avgMs: 0, n: 0 }
  st.fails++
  st.lastFail = Date.now()
  s[keyOf(provider, model)] = st
  save()
}

/** True while the model is in its failure cooldown window. */
export function isBlocked(provider: string, model: string): boolean {
  const st = load()[keyOf(provider, model)]
  if (!st) return false
  return st.fails >= FAIL_THRESHOLD && Date.now() - st.lastFail < COOLDOWN_MS
}

export function avgLatency(provider: string, model: string): number | null {
  const st = load()[keyOf(provider, model)]
  return st && st.n > 0 ? st.avgMs : null
}
