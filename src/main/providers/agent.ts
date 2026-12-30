import { spawn } from 'node:child_process'
import type { AppConfig, ChatStreamEvent, OutgoingMessage } from '@shared/types'
import { getKey } from '../security/keyStore'
import { getWorkspace, listDir, readTextFile, safeResolve } from '../security/sandbox'
import { writeFile, type FileOpDeps } from '../security/fileOps'
import { runCommand } from '../security/shell'
import { guardedFetch, withBackoff, classifyResponse, FatalHttpError, RetriableHttpError } from './http'
import { resolveCandidates, type Candidate } from './registry'
import { outboundSemaphore } from './queue'
import { reportSuccess, reportFailure } from './health'
import { canDispatch, recordRequest, recordTokens } from './rateLimiter'

type Emit = (e: ChatStreamEvent) => void

/** Probe which dev toolchains exist so the agent doesn't flail on missing ones. */
let toolCache: string | null = null
function probe(cmd: string): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    let out = ''
    const finish = (v: boolean): void => {
      if (!done) {
        done = true
        resolve(v)
      }
    }
    try {
      const child = spawn(cmd, ['--version'], { shell: true, windowsHide: true })
      const t = setTimeout(() => {
        child.kill()
        finish(false)
      }, 5000)
      child.stdout?.on('data', (d) => (out += d))
      child.stderr?.on('data', (d) => (out += d))
      child.on('error', () => {
        clearTimeout(t)
        finish(false)
      })
      child.on('close', (code) => {
        clearTimeout(t)
        // Require exit 0 AND a real version string — filters the Windows Store
        // "python"/"dotnet" app-execution stubs that exit 0 without a version.
        finish(code === 0 && /\d+\.\d+/.test(out))
      })
    } catch {
      finish(false)
    }
  })
}

async function detectTools(): Promise<string> {
  if (toolCache) return toolCache
  const names = ['node', 'npm', 'git', 'dotnet', 'python', 'py']
  const results = await Promise.all(names.map((n) => probe(n)))
  const line = names.map((n, i) => `${n} ${results[i] ? '✓' : '✗'}`).join(', ')
  toolCache = line
  return line
}

const MISSING_RE = /(is not recognized|not recognized as|No \.NET SDKs|command not found|cannot find|tapılmadı)/i

/**
 * Quality gates for agent-written code (lesson from a real session that
 * produced a 270-line file where EVERY method was a `pass` stub, presented as
 * "done"). Both feed their findings back into the tool result so the model
 * immediately sees and fixes the problem without burning an extra step.
 */

/** Heuristic stub detector: mostly-empty function bodies / TODO farms. */
export function detectStubs(content: string, ext: string): string | null {
  if (ext === '.py') {
    const defs = (content.match(/^\s*def\s+\w+/gm) ?? []).length
    const passes = (content.match(/^\s*pass\s*(#.*)?$/gm) ?? []).length
    const marks = (content.match(/\(stub\)|TODO|FIXME/gi) ?? []).length
    if (defs >= 4 && passes / defs >= 0.5)
      return `${passes}/${defs} funksiya boşdur ("pass") — hamısını REAL implement et, stub qəbul edilmir`
    if (marks >= 5) return `${marks} stub/TODO işarəsi var — real implement et`
    return null
  }
  if (['.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs'].includes(ext)) {
    const funcs = (content.match(/function\s+\w+|=>\s*\{|^\s*\w+\s*\([^)]*\)\s*\{/gm) ?? []).length
    const empties = (content.match(/\)\s*\{\s*\}/g) ?? []).length
    const marks = (content.match(/TODO|FIXME|not implemented/gi) ?? []).length
    if (funcs >= 4 && empties / funcs >= 0.5)
      return `${empties}/${funcs} funksiya boşdur — hamısını REAL implement et`
    if (marks >= 5) return `${marks} TODO işarəsi var — real implement et`
    return null
  }
  return null
}

/**
 * Parse-only syntax validation of a just-written file. Never EXECUTES the
 * code: `py_compile` and `node --check` only parse. Silently skips when the
 * interpreter isn't installed.
 */
export async function syntaxCheck(absPath: string, ext: string): Promise<string | null> {
  let cmd: string
  let args: string[]
  const env = { ...process.env }
  if (ext === '.py') {
    cmd = 'python'
    args = ['-m', 'py_compile', absPath]
    env['PYTHONDONTWRITEBYTECODE'] = '1'
  } else if (['.js', '.mjs', '.cjs'].includes(ext)) {
    cmd = 'node'
    args = ['--check', absPath]
  } else {
    return null
  }
  return new Promise((resolve) => {
    let done = false
    let stderr = ''
    const finish = (v: string | null): void => {
      if (!done) {
        done = true
        resolve(v)
      }
    }
    try {
      const child = spawn(cmd, args, { windowsHide: true, env })
      const t = setTimeout(() => {
        child.kill()
        finish(null)
      }, 10_000)
      child.stderr?.on('data', (d) => (stderr += d))
      child.on('error', () => {
        clearTimeout(t)
        finish(null) // interpreter missing — skip, not an error
      })
      child.on('close', (code) => {
        clearTimeout(t)
        finish(code === 0 ? null : stderr.trim().slice(-400) || `parse xətası (kod ${code})`)
      })
    } catch {
      finish(null)
    }
  })
}

const MAX_STEPS = 26
const MAX_READ = 30_000

/** The tools the coding agent may call. Every one is sandboxed to the workspace. */
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'İşçi qovluqdakı fayl və qovluqları göstər (nisbi yol).',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Nisbi qovluq, default "."' } }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'İşçi qovluqdan mətn faylını oxu.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'İşçi qovluqda fayl yarat və ya tam məzmunla üstündən yaz.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'İşçi qovluqda shell əmri işə sal (istifadəçidən təsdiq soruşulacaq).',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command']
      }
    }
  }
]

interface ApiToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}
interface ApiMessage {
  role: string
  content: string | null
  tool_calls?: ApiToolCall[]
}

// Generous: some providers hold the stream SILENT while generating long
// tool-call arguments (a whole file's content) — a tight idle cutoff was
// killing healthy runs and causing needless fallbacks.
const STREAM_IDLE_MS = 90_000
// Hard per-step wall clock: a "thinking" model that streams endlessly without
// finishing (observed: 191-517s/step, zero tool calls) must not zombify the
// run — abandon the candidate and move on.
const STEP_WALL_MS = 150_000

/**
 * One STREAMING completion with tools. Content deltas are pushed live via
 * `onDelta` (so the user sees the agent think instead of a frozen screen);
 * tool-call fragments are accumulated by index and returned whole.
 * Throws so the caller can fall back to the next candidate.
 */
async function completeStream(
  c: Candidate,
  messages: unknown[],
  cfg: AppConfig,
  onDelta: (t: string) => void,
  isCancelled: () => boolean,
  quickFail: boolean
): Promise<ApiMessage> {
  const key = await getKey(c.provider.keyRef)
  if (!key) throw new FatalHttpError(401, `${c.provider.label}: açar yoxdur.`)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(c.provider.extraHeaders ?? {}),
    Authorization: `Bearer ${key}`
  }
  const url = c.provider.baseUrl + (c.provider.chatPath ?? '/chat/completions')
  // Low temperature: tool-calling reliability collapses at high sampling temps
  // (observed live: mixed-language junk + tool calls written as prose).
  const body = JSON.stringify({
    model: c.model,
    messages,
    tools: TOOLS,
    tool_choice: 'auto',
    stream: true,
    temperature: 0.2,
    max_tokens: 4096
  })
  // One quick retry before abandoning the preferred model: a transient 429/5xx
  // shouldn't cost a model switch (users read every fallback as an error).
  const backoffCfg = quickFail
    ? { ...cfg.limits.backoff, maxRetries: 1, initialMs: 800 }
    : cfg.limits.backoff

  const res = await withBackoff(
    async () => {
      recordRequest(c.provider.id)
      const r = await guardedFetch(url, { method: 'POST', headers, body }, cfg.limits.requestTimeoutMs)
      if (!r.ok) classifyResponse(r.status, r.headers.get('retry-after'))
      return r
    },
    backoffCfg
  )
  if (!res.body) throw new FatalHttpError(502, 'Boş cavab (stream yoxdur).')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  const calls = new Map<number, ApiToolCall>()
  const stepStart = Date.now()

  try {
    for (;;) {
      if (isCancelled()) break
      if (Date.now() - stepStart > STEP_WALL_MS) {
        throw new FatalHttpError(408, `Addım ${Math.round(STEP_WALL_MS / 1000)}s limitini keçdi — model çox yavaşdır.`)
      }
      let idleTimer: ReturnType<typeof setTimeout> | undefined
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, rej) => {
          idleTimer = setTimeout(() => rej(new RetriableHttpError(408)), STREAM_IDLE_MS)
        })
      ]).finally(() => clearTimeout(idleTimer))
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      const linesArr = buffer.split('\n')
      buffer = linesArr.pop() ?? ''
      for (const line of linesArr) {
        const t = line.trim()
        if (!t.startsWith('data:')) continue
        const data = t.slice(5).trim()
        if (data === '[DONE]') continue
        try {
          const json = JSON.parse(data)
          const delta = json.choices?.[0]?.delta
          if (!delta) continue
          if (typeof delta.content === 'string' && delta.content) {
            content += delta.content
            onDelta(delta.content)
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx: number = tc.index ?? 0
              const acc = calls.get(idx) ?? {
                id: tc.id ?? `call_${idx}`,
                type: 'function' as const,
                function: { name: '', arguments: '' }
              }
              if (tc.id) acc.id = tc.id
              if (tc.function?.name) acc.function.name += tc.function.name
              if (tc.function?.arguments) acc.function.arguments += tc.function.arguments
              calls.set(idx, acc)
            }
          }
        } catch {
          /* partial line / keep-alive */
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }

  const tool_calls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
  if (!content && tool_calls.length === 0) throw new FatalHttpError(502, 'Model boş cavab qaytardı.')
  return { role: 'assistant', content: content || null, tool_calls: tool_calls.length ? tool_calls : undefined }
}

/** Non-streaming fallback: some provider/model combos are flaky with stream+tools. */
async function completeOnce(c: Candidate, messages: unknown[], cfg: AppConfig): Promise<ApiMessage> {
  const key = await getKey(c.provider.keyRef)
  if (!key) throw new FatalHttpError(401, `${c.provider.label}: açar yoxdur.`)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(c.provider.extraHeaders ?? {}),
    Authorization: `Bearer ${key}`
  }
  const url = c.provider.baseUrl + (c.provider.chatPath ?? '/chat/completions')
  const body = JSON.stringify({
    model: c.model,
    messages,
    tools: TOOLS,
    tool_choice: 'auto',
    stream: false,
    temperature: 0.2,
    max_tokens: 4096
  })
  recordRequest(c.provider.id)
  const r = await guardedFetch(url, { method: 'POST', headers, body }, cfg.limits.requestTimeoutMs)
  if (!r.ok) classifyResponse(r.status, r.headers.get('retry-after'))
  const json = (await r.json()) as { choices?: Array<{ message?: ApiMessage }> }
  const msg = json.choices?.[0]?.message
  if (!msg || (!msg.content && !msg.tool_calls?.length)) throw new FatalHttpError(502, 'Boş cavab.')
  return msg
}

/**
 * Rescue path for weak tool-callers: some models WRITE the tool call into the
 * text (`list_files{"path":"."}`) instead of using function calling — the run
 * then silently dies. We detect those, execute them for real, feed results
 * back, and remind the model to use proper function calling.
 */
function balancedJson(s: string, start: number): string | null {
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < s.length && i < start + 60_000; i++) {
    const ch = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return s.slice(start, i + 1)
    }
  }
  return null
}

export function extractPseudoCalls(text: string): Array<{ name: string; args: Record<string, unknown> }> {
  const out: Array<{ name: string; args: Record<string, unknown> }> = []
  const re = /\b(list_files|read_file|write_file|run_command)\s*\(?\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) && out.length < 3) {
    const braceStart = m.index + m[0].length - 1
    const json = balancedJson(text, braceStart)
    if (!json) continue
    try {
      const args = JSON.parse(json) as Record<string, unknown>
      out.push({ name: m[1], args })
    } catch {
      /* malformed — skip */
    }
  }
  return out
}

/** Announced-future-action patterns ("indi yazıram", "ADDIM 1 — ...") with no real work = stalled plan. */
const STALL_RE = /(yazıram|yaradıram|edəcə(m|yik)|başlayıram|ADDIM\s*\d|Addım\s*\d|indi\s+\S+\s+yaz|növbəti\s+addım)/i

/**
 * Sequential-failover WITHOUT losing progress: when we abandon a model mid-run,
 * summarise the tool work it already did so the next model continues from
 * there instead of restarting the task blind (files on disk + this summary).
 */
function summarizeProgress(convo: unknown[]): string | null {
  const lines: string[] = []
  for (let i = 0; i < convo.length; i++) {
    const m = convo[i] as { role?: string; tool_calls?: ApiToolCall[]; content?: string }
    if (m.role === 'assistant' && m.tool_calls?.length) {
      for (const tc of m.tool_calls) {
        lines.push(`- ${tc.function.name}(${tc.function.arguments.slice(0, 160)})`)
      }
    } else if (m.role === 'tool' && typeof m.content === 'string') {
      lines.push(`  → ${m.content.slice(0, 160).replace(/\s+/g, ' ')}`)
    }
  }
  if (!lines.length) return null
  return lines.join('\n').slice(0, 3000)
}

/** Trim old bulky tool outputs so the context doesn't balloon (keeps last 6 intact). */
function compactConvo(convo: unknown[]): void {
  const toolIdxs: number[] = []
  convo.forEach((m, i) => {
    if ((m as { role?: string }).role === 'tool') toolIdxs.push(i)
  })
  const old = toolIdxs.slice(0, Math.max(0, toolIdxs.length - 6))
  for (const i of old) {
    const m = convo[i] as { content?: string }
    if (typeof m.content === 'string' && m.content.length > 1500) {
      m.content = m.content.slice(0, 1500) + '\n…[köhnə alət nəticəsi ixtisar olundu]'
    }
  }
}

async function execTool(name: string, args: Record<string, unknown>, deps: FileOpDeps, emit: Emit): Promise<string> {
  // Some models mislabel the path arg — accept common aliases, reject empties.
  const asPath = (): string => {
    const v = args.path ?? args.file ?? args.filename ?? args.filepath ?? args.name
    return typeof v === 'string' ? v.trim() : ''
  }
  try {
    if (name === 'list_files') {
      const p = asPath() || '.'
      const entries = await listDir(p)
      emit({ type: 'tool', name, summary: `📂 ${p} (${entries.length})`, ok: true })
      return JSON.stringify(entries.map((e) => ({ path: e.path, dir: e.isDir, size: e.size })))
    }
    if (name === 'read_file') {
      const p = asPath()
      if (!p) {
        emit({ type: 'tool', name, summary: '✗ read_file: yol verilmədi', ok: false })
        return 'ERROR: "path" (fayl yolu) tələb olunur.'
      }
      const text = await readTextFile(p)
      emit({ type: 'tool', name, summary: `📄 oxundu: ${p}`, ok: true })
      return text.length > MAX_READ ? text.slice(0, MAX_READ) + '\n…[kəsildi]' : text
    }
    if (name === 'write_file') {
      const p = asPath()
      if (!p) {
        emit({ type: 'tool', name, summary: '✗ write_file: yol verilmədi', ok: false })
        return 'ERROR: "path" (fayl yolu) tələb olunur. write_file-i {"path":"...","content":"..."} ilə çağır.'
      }
      const content = typeof args.content === 'string' ? args.content : String(args.content ?? '')
      const r = await writeFile(p, content, deps)
      if (!r.ok) {
        emit({ type: 'tool', name, summary: `✏️ alınmadı: ${p}`, ok: false })
        return `ERROR: ${r.error}`
      }
      // Quality gates: instant feedback beats a wasted extra step.
      const ext = p.toLowerCase().slice(p.lastIndexOf('.'))
      let extra = ''
      const stub = detectStubs(content, ext)
      if (stub) extra += ` | ⚠ STUB XƏBƏRDARLIĞI: ${stub}`
      try {
        const syn = await syntaxCheck(safeResolve(p), ext)
        if (syn) extra += ` | ⚠ SİNTAKSİS XƏTASI (düzəlt!): ${syn}`
        else if (['.py', '.js', '.mjs', '.cjs'].includes(ext)) extra += ' | sintaksis ✓'
      } catch {
        /* sandbox reject — skip check */
      }
      emit({
        type: 'tool',
        name,
        summary: `✏️ yazıldı: ${p}${extra.includes('⚠') ? ' ⚠' : ''}`,
        ok: !extra.includes('SİNTAKSİS')
      })
      return `OK: ${r.path}${extra}`
    }
    if (name === 'run_command') {
      const cmd = typeof args.command === 'string' ? args.command : String(args.command ?? '')
      if (!cmd.trim()) {
        emit({ type: 'tool', name, summary: '✗ run_command: əmr verilmədi', ok: false })
        return 'ERROR: "command" tələb olunur.'
      }
      const r = await runCommand(cmd, deps)
      emit({ type: 'tool', name, summary: `▶ ${cmd} → ${r.cancelled ? 'ləğv' : 'kod ' + r.code}`, ok: r.ok })
      const combined = r.stdout + '\n' + r.stderr + '\n' + (r.error ?? '')
      const missing = !r.ok && (r.code === null || MISSING_RE.test(combined))
      const hint = missing
        ? ' HINT: bu əmr/alət uğursuz oldu (ola bilsin quraşdırılmayıb). Təkrar cəhd etmə — quraşdırma tələb etməyən həll seç (məs. write_file ilə HTML/JS) və ya istifadəçiyə quraşdırma linki ver.'
        : ''
      return JSON.stringify({ code: r.code, stdout: r.stdout.slice(-6000), stderr: r.stderr.slice(-3000), error: r.error }) + hint
    }
    return `ERROR: naməlum alət ${name}`
  } catch (e) {
    emit({ type: 'tool', name, summary: `✗ ${name}: ${(e as Error).message}`, ok: false })
    return `ERROR: ${(e as Error).message}`
  }
}

/**
 * Agentic coding turn: the model can read/write files and run commands in the
 * workspace via tool calls, looping until it produces a final answer.
 * Returns {provider, model, text} or null. Falls back across candidates; if a
 * model rejects tools it degrades to the next candidate.
 */
export async function runAgent(
  cfg: AppConfig,
  messages: OutgoingMessage[],
  deps: FileOpDeps,
  emit: Emit,
  isCancelled: () => boolean,
  candidatesOverride?: Candidate[]
): Promise<{ provider: string; model: string; text: string } | null> {
  if (!getWorkspace()) {
    emit({ type: 'error', message: 'Əvvəlcə işçi qovluq seç (yuxarıda 📁).', code: 'NO_WORKSPACE' })
    return null
  }
  const candidates = candidatesOverride ?? (await resolveCandidates(cfg, 'coding'))
  if (!candidates.length) {
    emit({ type: 'error', message: 'Model tapılmadı — Settings-də açar əlavə et.', code: 'NO_MODEL' })
    return null
  }

  const tools = await detectTools()
  const envNote = `Mühit: Windows, cmd.exe. Bu maşında quraşdırılmış alətlər: ${tools}. "✗" olan aləti işlətmə — ya quraşdırma linki ver, ya da quraşdırma tələb etməyən yanaşma seç.`

  // Session log — written to userData/agent-last.txt so failures are diagnosable
  // from a real user machine instead of guessing.
  const sessionLog: string[] = [`=== agent run ${new Date().toISOString()} | alətlər: ${tools}`]
  const release = await outboundSemaphore().acquire()
  let lastErr = ''
  let carryover: string | null = null
  try {
    for (let ci = 0; ci < candidates.length; ci++) {
      const c = candidates[ci]
      // Proactive rate-limit skip: budget spent → next provider, no wasted call.
      if (!canDispatch(c.provider.id)) {
        lastErr = 'yerli limit pəncərəsi dolub'
        sessionLog.push(`SKIP ${c.provider.id}/${c.model}: yerli rate-limit`)
        continue
      }
      if (ci > 0) {
        const prev = candidates[ci - 1]
        emit({ type: 'fallback', from: `${prev.provider.label}/${prev.model}`, to: `${c.provider.label}/${c.model}`, reason: `Əvvəlki model uğursuz oldu (${lastErr || 'naməlum'}) — alternativə keçilir.` })
      }
      emit({
        type: 'model',
        info: { segment: 'coding', provider: c.provider.id, providerLabel: c.provider.label, model: c.model, usedFallback: ci > 0, attemptedRoutes: ci + 1 }
      })

      const convo: unknown[] = messages.map((m, i) => ({
        role: m.role,
        content: i === 0 && m.role === 'system' ? `${m.content}\n\n${envNote}` : m.content
      }))
      if (carryover) {
        convo.push({
          role: 'user',
          content: `[SİSTEM QEYDİ] Əvvəlki model bu tapşırıq üzərində artıq işləyib və bu addımları icra edib (fayllar diskdə mövcuddur):\n${carryover}\nİşi SIFIRDAN başlama — bu vəziyyətdən davam et. Lazımdırsa faylları read_file ilə yoxla.`
        })
      }
      let finalText = ''
      let toolCallCount = 0
      let nudges = 0
      let pseudoBudget = 6
      const t0 = Date.now()
      const slog = (s: string): void => {
        sessionLog.push(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`)
      }
      slog(`MODEL ${c.provider.id}/${c.model}`)
      try {
        for (let step = 0; step < MAX_STEPS; step++) {
          if (isCancelled()) {
            emit({ type: 'done', fullText: finalText || '(ləğv edildi)', model: c.model, provider: c.provider.id })
            return { provider: c.provider.id, model: c.model, text: finalText }
          }
          compactConvo(convo)

          // Stream content live; separator between steps. If the stream itself
          // proves flaky (empty/silent), retry the SAME model non-streaming once
          // before giving up on it.
          let stepStarted = false
          const onDelta = (delta: string): void => {
            if (!stepStarted && finalText) {
              finalText += '\n'
              emit({ type: 'delta', text: '\n' })
            }
            stepStarted = true
            finalText += delta
            emit({ type: 'delta', text: delta })
          }
          let msg: ApiMessage
          try {
            msg = await completeStream(c, convo, cfg, onDelta, isCancelled, ci < candidates.length - 1)
          } catch (e) {
            const retriableStream =
              (e instanceof FatalHttpError && e.status === 502) ||
              (e instanceof RetriableHttpError && e.status === 408)
            if (!retriableStream) throw e
            slog(`stream xətası (${(e as Error).message}) → non-streaming təkrar`)
            msg = await completeOnce(c, convo, cfg)
            if (msg.content && !stepStarted) onDelta(msg.content)
          }

          if (!msg.tool_calls || msg.tool_calls.length === 0) {
            const text = msg.content ?? ''

            // Rescue 1: the model wrote tool calls as prose — execute them for real.
            const pseudo = extractPseudoCalls(text)
            if (pseudo.length && pseudoBudget > 0) {
              pseudoBudget -= pseudo.length
              slog(`pseudo-tool aşkarlandı: ${pseudo.map((p) => p.name).join(', ')}`)
              convo.push({ role: 'assistant', content: text })
              const results: string[] = []
              for (const pc of pseudo) {
                const r = await execTool(pc.name, pc.args, deps, emit)
                toolCallCount++
                results.push(`${pc.name} → ${r.slice(0, 2000)}`)
              }
              convo.push({
                role: 'user',
                content: `[SİSTEM QEYDİ] Mətndə yazdığın alət çağırışları real icra edildi:\n${results.join('\n')}\nDavam et. Bundan sonra alətləri YALNIZ function-calling mexanizmi ilə çağır — mətn kimi yazma.`
              })
              continue
            }

            // Rescue 2: plan-narration with zero real work — nudge it to act.
            if (toolCallCount === 0 && nudges < 2 && STALL_RE.test(text)) {
              nudges++
              slog(`stall aşkarlandı → nudge ${nudges}`)
              convo.push({ role: 'assistant', content: text })
              convo.push({
                role: 'user',
                content:
                  '[SİSTEM QEYDİ] Plan danışma — İCRA ET. Faylları indi write_file function-calling aləti ilə real yarat. Hər addımda ən azı bir alət çağır.'
              })
              continue
            }

            reportSuccess(c.provider.id, c.model, Date.now() - t0)
            recordTokens(c.provider.id, finalText.length / 4)
            slog(`DONE (${toolCallCount} alət çağırışı)`)
            emit({ type: 'done', fullText: finalText, model: c.model, provider: c.provider.id })
            return { provider: c.provider.id, model: c.model, text: finalText }
          }

          // Record the assistant tool-call turn, then execute each tool.
          convo.push({ role: 'assistant', content: msg.content ?? '', tool_calls: msg.tool_calls })
          for (const call of msg.tool_calls) {
            let args: Record<string, unknown> = {}
            try {
              args = JSON.parse(call.function.arguments || '{}')
            } catch {
              args = {}
            }
            const result = await execTool(call.function.name, args, deps, emit)
            toolCallCount++
            slog(`tool ${call.function.name}(${JSON.stringify(args).slice(0, 120)}) → ${result.slice(0, 100)}`)
            convo.push({ role: 'tool', tool_call_id: call.id, content: result })
          }
        }
        // Hit the step cap — tell the user clearly and how to continue.
        const cap = `\n\n⏸️ Addım limiti (${MAX_STEPS}) doldu — tapşırıq böyükdür. Davam etmək üçün **"davam et"** yaz (kiçik hissələrə bölmək daha yaxşıdır).`
        reportSuccess(c.provider.id, c.model, Date.now() - t0)
        emit({ type: 'delta', text: cap })
        emit({ type: 'done', fullText: finalText + cap, model: c.model, provider: c.provider.id })
        return { provider: c.provider.id, model: c.model, text: finalText }
      } catch (err) {
        lastErr = (err as Error).message
        sessionLog.push(`FAIL ${c.provider.id}/${c.model}: ${lastErr}`)
        reportFailure(c.provider.id, c.model)
        // Preserve completed work for the next candidate (files persist on disk;
        // the summary keeps the next model from restarting the task blind).
        carryover = summarizeProgress(convo) ?? carryover
        if (ci === candidates.length - 1) {
          emit({ type: 'error', message: `Agent uğursuz oldu: ${lastErr}` })
          return null
        }
        // else try next candidate
      }
    }
    emit({
      type: 'error',
      message: `Bütün provayderlər hazırda limitdədir və ya uğursuz oldu (${lastErr || 'səbəb yoxdur'}). Bir az sonra yenidən cəhd et.`,
      code: 'ALL_LIMITED'
    })
    return null
  } finally {
    release()
    try {
      const { app } = await import('electron')
      const { promises: fsp } = await import('node:fs')
      const { join } = await import('node:path')
      await fsp.writeFile(join(app.getPath('userData'), 'agent-last.txt'), sessionLog.join('\n'), 'utf8')
    } catch {
      /* logging must never break the run */
    }
  }
}
