import { app } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { getConfig } from './config/configManager'
import { getKey } from './security/keyStore'
import { resolveCandidates } from './providers/registry'
import { streamChat } from './providers/chat'
import { discoverVeoModel, generateVideo } from './providers/videoGen'
import { runAgent } from './providers/agent'
import { setWorkspace } from './security/sandbox'
import type { SegmentId } from '@shared/types'

/**
 * Live model benchmark (--bench): for each contender that the provider actually
 * serves, measure (T1) completion latency, (T2) tool-calling correctness,
 * (T3) Azerbaijani output quality. Writes a ranked table to diag-bench.txt.
 * Uses tiny prompts to stay within free-tier limits.
 */
export async function runBench(): Promise<void> {
  const cfg = getConfig()
  const lines: string[] = []
  const log = (...a: unknown[]): void => {
    const s = a.map(String).join(' ')
    lines.push(s)
    console.log(s)
  }
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

  // Explicit shortlist (user-suggested families + known-good) — merged with any
  // live catalog id that looks like an interesting coder/agentic model, so brand
  // new arrivals are picked up automatically.
  const EXPLICIT: Record<string, string[]> = {
    nvidia_nim: [
      'z-ai/glm-5.3',
      'z-ai/glm-5.2',
      'z-ai/glm-5.1',
      'deepseek-ai/deepseek-v4-pro',
      'deepseek-ai/deepseek-v4-flash',
      'moonshotai/kimi-k2.7-code',
      'moonshotai/kimi-k2.7',
      'moonshotai/kimi-k2.6',
      'minimaxai/minimax-m3',
      'minimaxai/minimax-m2.7',
      'qwen/qwen3-coder',
      'qwen/qwen3.6-27b',
      'mistralai/mistral-large-3-675b-instruct-2512',
      'nvidia/nemotron-3-super-120b-a12b',
      'openai/gpt-oss-120b',
      'meta/llama-4-maverick-17b-128e-instruct'
    ],
    openrouter: ['qwen/qwen3-coder:free', 'nvidia/nemotron-3-super-120b-a12b:free', 'openai/gpt-oss-120b:free']
  }
  const INTERESTING = /(glm-|kimi|minimax|coder|-code\b|codestral|devstral|qwen3\.6|deepseek)/i
  const TOOL = [
    {
      type: 'function',
      function: {
        name: 'write_file',
        description: 'Create a file with the given content.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' }, content: { type: 'string' } },
          required: ['path', 'content']
        }
      }
    }
  ]
  const TIMEOUT = 45_000

  interface Row {
    id: string
    t1ms: number | null
    t2ok: boolean
    t2ms: number | null
    t3ok: boolean | null
    err?: string
  }
  const rows: Row[] = []

  for (const [provId, explicit] of Object.entries(EXPLICIT)) {
    const p = cfg.providers[provId]
    if (!p) continue
    const key = await getKey(p.keyRef)
    if (!key) {
      log(`${provId}: NO KEY — skipped`)
      continue
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
      ...(p.extraHeaders ?? {})
    }
    const url = p.baseUrl + (p.chatPath ?? '/chat/completions')
    // Live catalog + auto-pickup of interesting new arrivals.
    let live: string[] = []
    try {
      const r = await fetch(p.baseUrl + (p.modelsPath ?? '/models'), { headers })
      const body = (await r.json()) as { data?: Array<{ id: string }> }
      live = (body.data ?? []).map((m) => m.id)
    } catch {
      /* keep empty */
    }
    const autoPickup = live.filter(
      (id) =>
        INTERESTING.test(id) &&
        !explicit.includes(id) &&
        !/(embed|guard|safety|rerank|detector|parse|nano|-2b|-4b|-7b|-8b)/i.test(id) &&
        (!p.freeOnly || id.includes(':free'))
    )
    if (autoPickup.length) log(`${provId} kataloqda maraqlı əlavələr: ${autoPickup.join(', ')}`)
    const models = [...explicit.filter((m) => !live.length || live.includes(m)), ...autoPickup.slice(0, 5)]
    const skipped = explicit.filter((m) => live.length && !live.includes(m))
    if (skipped.length) log(`NOT LIVE: ${skipped.join(', ')}`)

    for (const model of models) {
      const row: Row = { id: `${provId}::${model}`, t1ms: null, t2ok: false, t2ms: null, t3ok: null }
      const callOnce = async (body: unknown): Promise<{ ms: number; json: any; status?: number }> => {
        const ctrl = new AbortController()
        const t = setTimeout(() => ctrl.abort(), TIMEOUT)
        const t0 = Date.now()
        try {
          const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal })
          const ms = Date.now() - t0
          if (!r.ok) {
            const err = new Error(`HTTP ${r.status}`) as Error & { status?: number }
            err.status = r.status
            throw err
          }
          return { ms, json: await r.json() }
        } finally {
          clearTimeout(t)
        }
      }
      // Bench must not misreport a busy model as broken: one 4s-spaced retry on 429.
      const call = async (body: unknown): Promise<{ ms: number; json: any }> => {
        try {
          return await callOnce(body)
        } catch (e) {
          if ((e as { status?: number }).status === 429) {
            await sleep(4000)
            return await callOnce(body)
          }
          throw e
        }
      }
      // T1: latency
      try {
        const { ms } = await call({ model, messages: [{ role: 'user', content: 'Reply with exactly: OK' }], max_tokens: 8, stream: false })
        row.t1ms = ms
      } catch (e) {
        row.err = (e as Error).message
      }
      await sleep(250)
      // T2: tool call
      if (!row.err) {
        try {
          const { ms, json } = await call({
            model,
            messages: [{ role: 'user', content: 'Create a file named hello.txt containing exactly "Hi". Use the tool.' }],
            tools: TOOL,
            tool_choice: 'auto',
            max_tokens: 300,
            stream: false
          })
          const tc = json.choices?.[0]?.message?.tool_calls?.[0]
          if (tc?.function?.name === 'write_file') {
            try {
              const args = JSON.parse(tc.function.arguments || '{}')
              row.t2ok = typeof args.path === 'string' && args.path.length > 0
            } catch {
              row.t2ok = false
            }
          }
          row.t2ms = ms
        } catch (e) {
          row.err = (row.err ? row.err + '; ' : '') + 'T2: ' + (e as Error).message
        }
        await sleep(250)
        // T3: Azerbaijani (only if T1 passed)
        try {
          const { json } = await call({
            model,
            messages: [{ role: 'user', content: 'Azərbaycan dilində, bir cümlə ilə Bakı haqqında yaz.' }],
            max_tokens: 80,
            stream: false
          })
          const text: string = json.choices?.[0]?.message?.content ?? ''
          row.t3ok = /[əğışçöü]/i.test(text)
        } catch {
          row.t3ok = null
        }
        await sleep(250)
      }
      log(
        `${row.id} | T1 ${row.t1ms ?? '—'}ms | tool ${row.t2ok ? '✓' : '✗'} (${row.t2ms ?? '—'}ms) | AZ ${row.t3ok === null ? '?' : row.t3ok ? '✓' : '✗'}${row.err ? ' | ERR ' + row.err : ''}`
      )
      rows.push(row)
    }
  }

  // Ranked summary: tool-capable first, then by T2 latency.
  log('\n=== RANKED (agentic: tool✓, sürətə görə) ===')
  rows
    .filter((r) => r.t2ok)
    .sort((a, b) => (a.t2ms ?? 1e9) - (b.t2ms ?? 1e9))
    .forEach((r, i) => log(`${i + 1}. ${r.id}  T2=${r.t2ms}ms T1=${r.t1ms}ms AZ=${r.t3ok ? '✓' : '✗'}`))
  log('\n=== FAILED/NO-TOOL ===')
  rows.filter((r) => !r.t2ok).forEach((r) => log(`- ${r.id}  ${r.err ?? 'tool çağırmadı'}`))

  const out = path.join(app.getPath('userData'), 'diag-bench.txt')
  await fs.writeFile(out, lines.join('\n'), 'utf8')
  console.log('WROTE', out)
}

/**
 * Real agentic mini-task per model (--agent-bench --models=a,b,c): the SHORT
 * bench lied to us before (minimax-m3 looked fast, then zombied in real agent
 * work) — so finalists must prove themselves in an actual tool loop.
 */
export async function runAgentBench(): Promise<void> {
  const cfg = getConfig()
  const lines: string[] = []
  const log = (...a: unknown[]): void => {
    const s = a.map(String).join(' ')
    lines.push(s)
    console.log(s)
  }
  const arg = process.argv.find((a) => a.startsWith('--models='))
  const models = (arg ? arg.slice('--models='.length) : '').split(',').filter(Boolean)
  if (!models.length) {
    log('--models=id1,id2 verilməyib')
    return
  }
  const provider = cfg.providers['nvidia_nim']
  const deps = { confirm: async () => true, autoApprove: () => true }

  for (const model of models) {
    const tmp = path.join(app.getPath('temp'), `koda-abench-${Date.now()}`)
    await fs.mkdir(tmp, { recursive: true })
    setWorkspace(tmp)
    const t0 = Date.now()
    let tools = 0
    let err = ''
    const res = await runAgent(
      cfg,
      [
        {
          role: 'system',
          content:
            'Sən Windows-da işçi qovluqda işləyən proqram mühəndisi agentisən. Alətləri yalnız function-calling ilə çağır. Faylları real yarat.'
        },
        { role: 'user', content: 'app.js faylı yarat: içində console.log("salam") olsun. Sonra bir cümlə ilə təsdiqlə.' }
      ],
      deps,
      (e) => {
        if (e.type === 'tool') tools++
        else if (e.type === 'error') err = e.message
      },
      () => false,
      [{ provider, model }]
    )
    const dur = ((Date.now() - t0) / 1000).toFixed(1)
    let fileOk = false
    try {
      fileOk = (await fs.readFile(path.join(tmp, 'app.js'), 'utf8')).includes('salam')
    } catch {
      /* missing */
    }
    log(`${model} | ${res ? 'OK' : 'FAIL'} | ${dur}s | tools=${tools} | fayl=${fileOk ? '✓' : '✗'}${err ? ' | ' + err.slice(0, 120) : ''}`)
  }
  await fs.writeFile(path.join(app.getPath('userData'), 'diag-agent-bench.txt'), lines.join('\n'), 'utf8')
}

/**
 * Orchestration limit test (--limit-test): pure limiter logic + a no-network
 * integration check — with every provider's budget exhausted, streamChat must
 * emit ALL_LIMITED without sending a single request.
 */
export async function runLimitTest(): Promise<void> {
  const cfg = getConfig()
  const { configureLimits, canDispatch, recordRequest, recordTokens, usageSnapshot } = await import(
    './providers/rateLimiter'
  )
  const { streamChat } = await import('./providers/chat')
  const lines: string[] = []
  const log = (...a: unknown[]): void => {
    const s = a.map(String).join(' ')
    lines.push(s)
    console.log(s)
  }
  let pass = 0
  let fail = 0
  const check = (name: string, ok: boolean): void => {
    ok ? pass++ : fail++
    log(`${ok ? '✓' : '✗'} ${name}`)
  }

  // 1) Pure limiter logic.
  configureLimits({ enabled: true, providers: { t1: { rpm: 2 }, t2: { tpm: 100 } } })
  check('boş pəncərə → icazə', canDispatch('t1'))
  recordRequest('t1')
  recordRequest('t1')
  check('rpm dolu → rədd', !canDispatch('t1'))
  check('naməlum provayder → icazə', canDispatch('bilinmir'))
  recordTokens('t2', 150)
  check('tpm dolu → rədd', !canDispatch('t2'))
  check('snapshot dolu', usageSnapshot().some((u) => u.provider === 't1' && u.rpmUsed === 2))

  // 2) No-network integration: exhaust EVERY configured provider, then send.
  const exhausted: Record<string, { rpm: number }> = {}
  for (const id of Object.keys(cfg.providers)) exhausted[id] = { rpm: 1 }
  configureLimits({ enabled: true, providers: exhausted })
  for (const id of Object.keys(cfg.providers)) recordRequest(id)
  let errCode = ''
  await streamChat(cfg, 'chat', [{ role: 'user', content: 'salam' }], (e) => {
    if (e.type === 'error') errCode = e.code ?? e.message
  })
  check('hamısı limitdə → ALL_LIMITED (şəbəkəsiz)', errCode === 'ALL_LIMITED')

  // Restore real config limits.
  configureLimits(cfg.orchestration)

  // 3) Quality gates (stub detector + parse-only syntax check).
  const { detectStubs, syntaxCheck } = await import('./providers/agent')
  const stubby =
    'class C:\n' +
    ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => `    def ${n}(self):\n        pass`).join('\n') +
    '\n'
  check('stub detektoru: boş fayl → xəbərdarlıq', detectStubs(stubby, '.py') !== null)
  check('stub detektoru: real kod → sakit', detectStubs('def a():\n    return 1\n', '.py') === null)

  const tmpDir = path.join(app.getPath('temp'), 'koda-qc-' + Date.now())
  await fs.mkdir(tmpDir, { recursive: true })
  const badPy = path.join(tmpDir, 'bad.py')
  const goodPy = path.join(tmpDir, 'good.py')
  await fs.writeFile(badPy, 'def x(:\n    pass\n', 'utf8')
  await fs.writeFile(goodPy, 'def x():\n    return 42\n', 'utf8')
  const badRes = await syntaxCheck(badPy, '.py')
  const goodRes = await syntaxCheck(goodPy, '.py')
  if (badRes === null && goodRes === null) {
    log('~ sintaksis yoxlaması: python tapılmadı, ötürüldü (xəta deyil)')
  } else {
    check('sintaksis: xətalı .py → aşkarlanır', badRes !== null)
    check('sintaksis: düzgün .py → sakit', goodRes === null)
  }

  log(`\nNƏTİCƏ: ${pass} keçdi, ${fail} uğursuz`)
  await fs.writeFile(path.join(app.getPath('userData'), 'diag-limit.txt'), lines.join('\n'), 'utf8')
}

/**
 * Custom-provider lifecycle test (--custom-test): add → present in config +
 * allowlist + prepended to candidates → remove → gone. Offline (uses modelId).
 */
export async function runCustomTest(): Promise<void> {
  const lines: string[] = []
  const log = (...a: unknown[]): void => {
    const s = a.map(String).join(' ')
    lines.push(s)
    console.log(s)
  }
  let pass = 0
  let fail = 0
  const check = (name: string, ok: boolean): void => {
    ok ? pass++ : fail++
    log(`${ok ? '✓' : '✗'} ${name}`)
  }
  const { addCustomProvider, removeCustomProvider, getConfig } = await import('./config/configManager')
  const { resolveCandidates } = await import('./providers/registry')
  const { isAllowedUrl } = await import('./net/allowlist')

  const { id } = await addCustomProvider({
    label: 'Diag Zen',
    baseUrl: 'https://diag-zen.invalid/v1/',
    apiKey: 'sk-test',
    modelId: 'diag-model',
    segments: ['coding'],
    primary: true
  })
  log('əlavə olundu id =', id)
  const p = getConfig().providers[id]
  check('config-də var + custom', Boolean(p?.custom))
  check('baseUrl normallaşdı (sonda / yox)', p?.baseUrl === 'https://diag-zen.invalid/v1')
  check('modelId saxlanıldı', p?.modelId === 'diag-model')
  check('allowlist domeni əlavə etdi', isAllowedUrl('https://diag-zen.invalid/v1/chat/completions'))

  const cands = await resolveCandidates(getConfig(), 'coding')
  check('candidates-də ƏSAS kimi öndədir', cands[0]?.provider.id === id && cands[0]?.model === 'diag-model')
  check('yalnız hədəf seqmentdə', (await resolveCandidates(getConfig(), 'design')).every((c) => c.provider.id !== id))

  await removeCustomProvider(id)
  check('silindikdən sonra config-də yoxdur', !getConfig().providers[id])
  check('silindikdən sonra allowlist-dən çıxdı', !isAllowedUrl('https://diag-zen.invalid/v1/chat/completions'))

  log(`\nNƏTİCƏ: ${pass} keçdi, ${fail} uğursuz`)
  await fs.writeFile(path.join(app.getPath('userData'), 'diag-custom.txt'), lines.join('\n'), 'utf8')
}

/** Verify the coding agent actually creates a file via tool calls. */
export async function runAgentTest(): Promise<void> {
  const cfg = getConfig()
  const lines: string[] = []
  const log = (...a: unknown[]): void => {
    const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')
    lines.push(s)
    console.log(s)
  }
  const tmp = path.join(app.getPath('temp'), 'koda-agent-test-' + Date.now())
  await fs.mkdir(tmp, { recursive: true })
  setWorkspace(tmp)
  const tStart = Date.now()
  log('AGENT TEST workspace:', tmp)
  const deps = { confirm: async () => true, autoApprove: () => true }
  const res = await runAgent(
    cfg,
    [
      {
        role: 'system',
        content:
          'Sən Windows-da işçi qovluqda işləyən proqram mühəndisi agentisən. write_file ilə real fayllar yarat. İstifadəçi stack deməyibsə GUI/tətbiq üçün DEFAULT tək fayllı HTML/CSS/JS (index.html) yarat — quraşdırmasız brauzerdə açılır.'
      },
      { role: 'user', content: 'Windows üçün sadə kalkulyator tətbiqi yarat.' }
    ],
    deps,
    (e) => {
      if (e.type === 'tool') log('  TOOL', e.summary)
      else if (e.type === 'model') log('  MODEL', e.info.provider + '/' + e.info.model)
      else if (e.type === 'fallback') log('  FALLBACK', e.reason)
      else if (e.type === 'error') log('  ERROR', e.message)
      else if (e.type === 'done') log('  DONE', e.fullText.slice(0, 160).replace(/\s+/g, ' '))
    },
    () => false
  )
  log('RESULT:', res ? res.model : 'FAILED', `| DURATION ${((Date.now() - tStart) / 1000).toFixed(1)}s`)
  const created = await fs.readdir(tmp).catch(() => [])
  log('FILES CREATED:', created.join(', ') || '(none)')
  await fs.writeFile(path.join(app.getPath('userData'), 'diag-agent.txt'), lines.join('\n'), 'utf8')
}

/** One real Veo generation, end-to-end, to verify submit→poll→download→save. */
export async function runVideoTest(): Promise<void> {
  const cfg = getConfig()
  const lines: string[] = []
  const log = (...a: unknown[]): void => {
    const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')
    lines.push(s)
    console.log(s)
  }
  log('VIDEO TEST', new Date().toISOString())
  await generateVideo(
    cfg,
    'google_veo',
    'A calm ocean at sunset with gentle waves, cinematic, a few seconds',
    (e) => log('EVENT', e),
    () => false
  )
  await fs.writeFile(path.join(app.getPath('userData'), 'diag-video.txt'), lines.join('\n'), 'utf8')
}

/**
 * Headless probe, runnable via `Koda Studio.exe --diag`. Runs inside the real
 * app identity so safeStorage (app-bound on Windows) can read stored keys.
 * Verifies the FULL selection + fallback pipeline per segment against live keys.
 * Writes a report to userData/diag-output.txt.
 */
export async function runDiagnostics(): Promise<void> {
  const cfg = getConfig()
  const lines: string[] = []
  const log = (...a: unknown[]): void => {
    lines.push(a.map(String).join(' '))
  }
  log('=== Koda Studio diagnostics ===', new Date().toISOString())

  // Which providers have keys.
  for (const p of Object.values(cfg.providers)) {
    if (p.kind !== 'openai-compatible') continue
    log(`${p.label}: key ${(await getKey(p.keyRef)) ? 'YES' : 'no'}`)
  }

  const segments: Array<Exclude<SegmentId, 'video'>> = ['chat', 'coding', 'design']
  for (const seg of segments) {
    log(`\n##### SEGMENT: ${seg} #####`)
    const cands = await resolveCandidates(cfg, seg)
    log('ranked candidates:')
    cands.forEach((c, i) => log(`  ${i + 1}. ${c.provider.id} / ${c.model}`))
    if (!cands.length) {
      log('  (no candidates — check keys/config)')
      continue
    }
    const prompt =
      seg === 'coding'
        ? 'Write a one-line Python hello world.'
        : 'Salam! Bir cümlə ilə özünü təqdim et.'
    let answered = ''
    const res = await streamChat(cfg, seg, [{ role: 'user', content: prompt }], (e) => {
      if (e.type === 'model') log('  → trying', e.info.provider + '/' + e.info.model)
      else if (e.type === 'fallback') log('  ↳', e.reason)
      else if (e.type === 'delta') answered += e.text
      else if (e.type === 'done')
        log('  ✓ DONE via', e.provider + '/' + e.model, '=>', e.fullText.slice(0, 120).replace(/\s+/g, ' '))
      else if (e.type === 'error') log('  ✗ ERROR', e.message)
    })
    log('  RESULT:', res ? `${res.provider}/${res.model} (${answered.length} chars)` : 'FAILED')
  }

  // Vision (image→understanding) end-to-end: send a 1x1 red PNG and ask its colour.
  log('\n##### VISION test (design segment, real image) #####')
  const redPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  let visionAnswer = ''
  const vres = await streamChat(
    cfg,
    'design',
    [{ role: 'user', content: 'What is the dominant color of this image? Answer with one word.', images: [redPng] }],
    (e) => {
      if (e.type === 'model') log('  → vision model', e.info.provider + '/' + e.info.model)
      else if (e.type === 'delta') visionAnswer += e.text
      else if (e.type === 'error') log('  ✗ vision error', e.message)
    }
  )
  log('  vision answer:', visionAnswer.slice(0, 80).replace(/\s+/g, ' ') || '(none)', '| via', vres ? vres.model : 'FAILED')

  // Video providers reachability (auth + model discovery only — no paid render).
  log('\n##### VIDEO providers (reachability) #####')
  const veo = cfg.providers['google_veo']
  if (veo) {
    const k = await getKey(veo.keyRef)
    if (!k) log('google_veo: no key')
    else {
      try {
        const m = await discoverVeoModel(veo, k, cfg.limits.requestTimeoutMs)
        log('google_veo: key OK, Veo model =', m ?? '(none found — check quota/access)')
      } catch (e) {
        log('google_veo probe error:', (e as Error).message)
      }
    }
  }
  const kling = cfg.providers['kling']
  if (kling) {
    const k = await getKey(kling.keyRef)
    log('kling: key', k ? `YES (format ${k.includes(':') ? 'ok' : 'MISSING SECRET — need ACCESSKEY:SECRETKEY'})` : 'no')
  }

  const out = path.join(app.getPath('userData'), 'diag-output.txt')
  await fs.writeFile(out, lines.join('\n'), 'utf8')
  console.log('WROTE', out)
}
