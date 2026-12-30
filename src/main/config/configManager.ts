import { app } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { AppConfig, ProviderConfig, SegmentId } from '@shared/types'
import { setAllowedDomains } from '../net/allowlist'
import { configureConcurrency } from '../providers/queue'
import { configureLimits } from '../providers/rateLimiter'

/**
 * Loads config/default-config.json (bundled, read-only) and deep-merges an
 * optional userData/local-config.json so the user can override models/providers
 * WITHOUT editing the source. Side effects: registers the network allowlist and
 * the outbound concurrency limit derived from config.
 */

let current: AppConfig | null = null

function defaultConfigPath(): string {
  // Compiled main lives at <root>/out/main/index.js; config sits at <root>/config.
  // This resolves correctly both unpacked and inside app.asar (files: config/**).
  return path.join(__dirname, '..', '..', 'config', 'default-config.json')
}
function localConfigPath(): string {
  return path.join(app.getPath('userData'), 'local-config.json')
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function deepMerge<T>(base: T, override: unknown): T {
  if (!isObject(base) || !isObject(override)) return (override as T) ?? base
  const out: Record<string, unknown> = { ...base }
  for (const [k, v] of Object.entries(override)) {
    out[k] = isObject(v) && isObject((base as Record<string, unknown>)[k])
      ? deepMerge((base as Record<string, unknown>)[k], v)
      : v
  }
  return out as T
}

export async function loadConfig(): Promise<AppConfig> {
  const raw = await fs.readFile(defaultConfigPath(), 'utf8')
  let cfg = JSON.parse(raw) as AppConfig
  try {
    const localRaw = await fs.readFile(localConfigPath(), 'utf8')
    cfg = deepMerge(cfg, JSON.parse(localRaw))
  } catch {
    /* no local overrides — fine */
  }

  // Aggregate every provider's allowed domains into the network guard.
  const domains = new Set<string>()
  for (const p of Object.values(cfg.providers)) {
    for (const d of p.allowedDomains ?? []) domains.add(d)
  }
  setAllowedDomains([...domains])
  configureConcurrency(cfg.limits.maxConcurrentRequests)
  configureLimits(cfg.orchestration)

  current = cfg
  return cfg
}

export function getConfig(): AppConfig {
  if (!current) throw new Error('Config yüklənməyib.')
  return current
}

/** Persist a user override (e.g. changed model preference) to local-config.json. */
export async function saveLocalOverride(patch: unknown): Promise<void> {
  let existing: unknown = {}
  try {
    existing = JSON.parse(await fs.readFile(localConfigPath(), 'utf8'))
  } catch {
    /* none yet */
  }
  const merged = deepMerge(existing as Record<string, unknown>, patch)
  await fs.writeFile(localConfigPath(), JSON.stringify(merged, null, 2), 'utf8')
  await loadConfig()
}

// ---- Custom (user-added) providers --------------------------------------

interface LocalFile {
  providers?: Record<string, ProviderConfig>
  [k: string]: unknown
}

async function readLocal(): Promise<LocalFile> {
  try {
    return JSON.parse(await fs.readFile(localConfigPath(), 'utf8')) as LocalFile
  } catch {
    return {}
  }
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'provider'
  )
}

export interface CustomProviderInput {
  label: string
  baseUrl: string
  apiKey: string
  modelId?: string
  segments: SegmentId[]
  primary?: boolean
}

/**
 * Register a user-defined OpenAI-compatible provider. Persists the provider to
 * local-config.json (so it merges into the live config on every load and gains
 * allowlist/health/orchestration integration for free) and returns the id +
 * keyRef so the caller can store the API key via safeStorage.
 */
export async function addCustomProvider(input: CustomProviderInput): Promise<{ id: string; keyRef: string }> {
  const url = new URL(input.baseUrl) // throws on invalid — caller surfaces it
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Base URL http(s) olmalıdır.')
  }
  const base = 'custom_' + slugify(input.label)
  const local = await readLocal()
  local.providers = local.providers ?? {}
  const taken = new Set([...Object.keys(local.providers), ...Object.keys(current?.providers ?? {})])
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`

  const provider: ProviderConfig = {
    id,
    label: input.label.trim() || id,
    kind: 'openai-compatible',
    baseUrl: input.baseUrl.replace(/\/+$/, ''),
    modelsPath: '/models',
    chatPath: '/chat/completions',
    authScheme: 'Bearer',
    keyRef: id,
    keyPageUrl: url.origin,
    keyInstructions: 'İstifadəçi tərəfindən əlavə edilmiş provayder.',
    allowedDomains: [url.hostname],
    custom: true,
    segments: input.segments,
    modelId: input.modelId?.trim() || undefined,
    primary: input.primary ?? true,
    extraHeaders: {}
  }
  local.providers[id] = provider
  await fs.writeFile(localConfigPath(), JSON.stringify(local, null, 2), 'utf8')
  await loadConfig()
  return { id, keyRef: id }
}

/** Remove a custom provider from local-config. Returns its keyRef so the caller can delete the key. */
export async function removeCustomProvider(id: string): Promise<string | null> {
  const local = await readLocal()
  const p = local.providers?.[id]
  if (!p || !p.custom) return null
  delete local.providers![id]
  await fs.writeFile(localConfigPath(), JSON.stringify(local, null, 2), 'utf8')
  await loadConfig()
  return p.keyRef
}
