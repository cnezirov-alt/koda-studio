import { spawn } from 'node:child_process'
import { getWorkspace } from './sandbox'
import { append } from './opLog'
import type { ConfirmFn, FileOpDeps } from './fileOps'

/**
 * Shell execution is OFF the happy path: every command is shown to the user and
 * must be confirmed before it runs (unless the explicit auto-approve toggle is
 * on, which defaults to OFF). Commands run with cwd pinned to the workspace.
 */

export interface ShellResult {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
  error?: string
  cancelled?: boolean
}

const MAX_OUTPUT = 200_000
const DEFAULT_TIMEOUT = 120_000

export async function runCommand(
  command: string,
  deps: FileOpDeps,
  timeoutMs = DEFAULT_TIMEOUT
): Promise<ShellResult> {
  const cwd = getWorkspace()
  if (!cwd) return { ok: false, code: null, stdout: '', stderr: '', error: 'İşçi qovluq seçilməyib.' }

  if (!deps.autoApprove()) {
    const approved = await deps.confirm({
      title: 'Terminal əmrinin təsdiqi',
      message: `Bu əmr icra ediləcək:\n\n${command}\n\nQovluq: ${cwd}`,
      affected: [command]
    })
    if (!approved) {
      return { ok: false, code: null, stdout: '', stderr: '', cancelled: true, error: 'İstifadəçi imtina etdi.' }
    }
  }

  await append({ op: 'rename', path: `shell:${command}`, restorable: false })

  return new Promise<ShellResult>((resolve) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      resolve({ ok: false, code: null, stdout, stderr, error: `Vaxt bitdi (${timeoutMs}ms).` })
    }, timeoutMs)

    child.stdout.on('data', (d) => {
      stdout = (stdout + d.toString()).slice(-MAX_OUTPUT)
    })
    child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-MAX_OUTPUT)
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, code: null, stdout, stderr, error: err.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, code, stdout, stderr })
    })
  })
}

export type { ConfirmFn }
