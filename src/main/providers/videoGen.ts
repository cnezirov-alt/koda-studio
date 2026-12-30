import { app } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { AppConfig, ProviderConfig, VideoGenEvent } from '@shared/types'
import { getKey } from '../security/keyStore'
import { getWorkspace } from '../security/sandbox'
import { guardedFetch } from './http'

/**
 * Real cloud video generation. Both providers are asynchronous (submit a job,
 * poll until ready, download the file). We stream status back to the renderer.
 *
 * Honesty: results carry provider watermarks and consume the provider's free
 * quota — never presented as "unlimited/free".
 */

export type { VideoGenEvent }

type Emit = (e: VideoGenEvent) => void
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function saveVideo(bytes: Buffer, providerId: string): Promise<string> {
  const dir = getWorkspace() ?? app.getPath('videos') ?? app.getPath('userData')
  const file = path.join(dir, `koda-video-${providerId}-${Date.now()}.mp4`)
  await fs.writeFile(file, bytes)
  return file
}

// ---- Google Veo (Gemini API) --------------------------------------------

/** Discover the current Veo model id (no hardcoding). */
export async function discoverVeoModel(p: ProviderConfig, key: string, timeoutMs: number): Promise<string | null> {
  const r = await guardedFetch(`${p.baseUrl}/v1beta/models?key=${encodeURIComponent(key)}`, { method: 'GET' }, timeoutMs)
  if (!r.ok) return null
  const body = (await r.json()) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> }
  const models = body.models ?? []
  const veos = models
    .map((m) => m.name ?? '')
    .filter((n) => /veo/i.test(n))
    .sort()
    .reverse() // newest first (veo-3 before veo-2)
  return veos[0] ?? null
}

async function generateVeo(
  p: ProviderConfig,
  key: string,
  prompt: string,
  cfg: AppConfig,
  emit: Emit,
  isCancelled: () => boolean
): Promise<void> {
  const timeoutMs = cfg.limits.requestTimeoutMs
  emit({ type: 'status', message: 'Veo modeli axtarılır…' })
  const model = await discoverVeoModel(p, key, timeoutMs)
  if (!model) {
    emit({ type: 'error', message: 'Veo modeli tapılmadı (key yanlış ola bilər və ya kvota bağlıdır).' })
    return
  }
  emit({ type: 'status', message: `Model: ${model}. İş göndərilir…` })

  const submit = await guardedFetch(
    `${p.baseUrl}/v1beta/${model}:predictLongRunning?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: { aspectRatio: '16:9' }
      })
    },
    timeoutMs
  )
  if (!submit.ok) {
    emit({ type: 'error', message: `Göndərmə xətası (${submit.status}): ${(await submit.text()).slice(0, 300)}` })
    return
  }
  const op = (await submit.json()) as { name?: string }
  if (!op.name) {
    emit({ type: 'error', message: 'Əməliyyat adı alınmadı.' })
    return
  }

  emit({ type: 'status', message: 'Video render olunur… (bu bir neçə dəqiqə çəkə bilər)' })
  for (let i = 0; i < 60; i++) {
    if (isCancelled()) {
      emit({ type: 'error', message: 'Ləğv edildi.' })
      return
    }
    await sleep(5000)
    const poll = await guardedFetch(
      `${p.baseUrl}/v1beta/${op.name}?key=${encodeURIComponent(key)}`,
      { method: 'GET' },
      timeoutMs
    )
    if (!poll.ok) continue
    const st = (await poll.json()) as {
      done?: boolean
      error?: { message?: string }
      response?: Record<string, unknown>
    }
    if (st.error) {
      emit({ type: 'error', message: st.error.message ?? 'Render xətası.' })
      return
    }
    if (st.done) {
      const uri = extractVeoUri(st.response)
      if (!uri) {
        emit({ type: 'error', message: 'Nəticə URI-si tapılmadı.' })
        return
      }
      emit({ type: 'status', message: 'Video yüklənir…' })
      const dl = await guardedFetch(
        uri.includes('key=') ? uri : `${uri}${uri.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`,
        { method: 'GET' },
        timeoutMs
      )
      if (!dl.ok) {
        emit({ type: 'done', url: uri, watermark: true, provider: p.id })
        return
      }
      const buf = Buffer.from(await dl.arrayBuffer())
      const file = await saveVideo(buf, p.id)
      emit({ type: 'done', path: file, watermark: true, provider: p.id })
      return
    }
    emit({ type: 'status', message: `Render davam edir… (${(i + 1) * 5}s)` })
  }
  emit({ type: 'error', message: 'Vaxt bitdi (render çox uzun çəkdi).' })
}

function extractVeoUri(response?: Record<string, unknown>): string | null {
  if (!response) return null
  // Defensive: schema has shifted across Veo versions.
  const j = response as any
  return (
    j?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ??
    j?.generatedVideos?.[0]?.video?.uri ??
    j?.predictions?.[0]?.videoUri ??
    j?.predictions?.[0]?.video?.uri ??
    null
  )
}

// ---- Kling (JWT-signed) --------------------------------------------------

function klingJwt(accessKey: string, secretKey: string): string {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const now = Math.floor(Date.now() / 1000)
  const payload = base64url(JSON.stringify({ iss: accessKey, exp: now + 1800, nbf: now - 5 }))
  const sig = crypto.createHmac('sha256', secretKey).update(`${header}.${payload}`).digest('base64url')
  return `${header}.${payload}.${sig}`
}
function base64url(s: string): string {
  return Buffer.from(s).toString('base64url')
}

async function generateKling(
  p: ProviderConfig,
  key: string,
  prompt: string,
  cfg: AppConfig,
  emit: Emit,
  isCancelled: () => boolean
): Promise<void> {
  const timeoutMs = cfg.limits.requestTimeoutMs
  const [accessKey, secretKey] = key.split(':')
  if (!accessKey || !secretKey) {
    emit({ type: 'error', message: 'Kling açarı "ACCESSKEY:SECRETKEY" formatında olmalıdır.' })
    return
  }
  const auth = `Bearer ${klingJwt(accessKey, secretKey)}`
  emit({ type: 'status', message: 'Kling işi göndərilir…' })
  const submit = await guardedFetch(
    `${p.baseUrl}/v1/videos/text2video`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: auth },
      body: JSON.stringify({ model_name: 'kling-v1', prompt, duration: '5', aspect_ratio: '16:9' })
    },
    timeoutMs
  )
  if (!submit.ok) {
    emit({ type: 'error', message: `Göndərmə xətası (${submit.status}): ${(await submit.text()).slice(0, 300)}` })
    return
  }
  const sj = (await submit.json()) as { data?: { task_id?: string } }
  const taskId = sj.data?.task_id
  if (!taskId) {
    emit({ type: 'error', message: 'task_id alınmadı.' })
    return
  }
  emit({ type: 'status', message: 'Video render olunur…' })
  for (let i = 0; i < 60; i++) {
    if (isCancelled()) {
      emit({ type: 'error', message: 'Ləğv edildi.' })
      return
    }
    await sleep(5000)
    const poll = await guardedFetch(
      `${p.baseUrl}/v1/videos/text2video/${taskId}`,
      { method: 'GET', headers: { Authorization: `Bearer ${klingJwt(accessKey, secretKey)}` } },
      timeoutMs
    )
    if (!poll.ok) continue
    const pj = (await poll.json()) as {
      data?: { task_status?: string; task_result?: { videos?: Array<{ url?: string }> } }
    }
    const status = pj.data?.task_status
    if (status === 'succeed') {
      const url = pj.data?.task_result?.videos?.[0]?.url
      if (!url) {
        emit({ type: 'error', message: 'Video URL tapılmadı.' })
        return
      }
      const dl = await guardedFetch(url, { method: 'GET' }, timeoutMs)
      if (!dl.ok) {
        emit({ type: 'done', url, watermark: true, provider: p.id })
        return
      }
      const file = await saveVideo(Buffer.from(await dl.arrayBuffer()), p.id)
      emit({ type: 'done', path: file, watermark: true, provider: p.id })
      return
    }
    if (status === 'failed') {
      emit({ type: 'error', message: 'Render uğursuz oldu.' })
      return
    }
    emit({ type: 'status', message: `Render davam edir… (${(i + 1) * 5}s)` })
  }
  emit({ type: 'error', message: 'Vaxt bitdi.' })
}

// ---- Entry ---------------------------------------------------------------

export async function generateVideo(
  cfg: AppConfig,
  providerId: string,
  prompt: string,
  emit: Emit,
  isCancelled: () => boolean
): Promise<void> {
  const p = cfg.providers[providerId]
  if (!p) {
    emit({ type: 'error', message: 'Provayder tapılmadı.' })
    return
  }
  const key = await getKey(p.keyRef)
  if (!key) {
    emit({ type: 'error', message: `${p.label}: açar təyin edilməyib (Settings).` })
    return
  }
  try {
    if (providerId === 'google_veo') await generateVeo(p, key, prompt, cfg, emit, isCancelled)
    else if (providerId === 'kling') await generateKling(p, key, prompt, cfg, emit, isCancelled)
    else emit({ type: 'error', message: 'Bu provayder üçün video generasiya dəstəklənmir.' })
  } catch (e) {
    emit({ type: 'error', message: (e as Error).message })
  }
}
