import { promises as fs, realpathSync } from 'node:fs'
import path from 'node:path'

/**
 * Workspace jail. The app may only touch files inside the single folder the
 * user picked at startup. Every path from the renderer flows through
 * `safeResolve` which rejects traversal (`../../`), absolute escapes and
 * symlink escapes.
 */

export class SandboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SandboxError'
  }
}

let workspaceRoot: string | null = null

export function getWorkspace(): string | null {
  return workspaceRoot
}

export function setWorkspace(dir: string): string {
  const real = realpathSync(dir) // throws if it doesn't exist
  workspaceRoot = real
  return real
}

function requireWorkspace(): string {
  if (!workspaceRoot) throw new SandboxError('İşçi qovluq seçilməyib.')
  return workspaceRoot
}

/**
 * Resolve a (possibly relative) path and guarantee it stays inside the
 * workspace. Returns the absolute, normalised path. Throws SandboxError on any
 * escape attempt.
 */
export function safeResolve(userPath: string): string {
  const root = requireWorkspace()
  if (typeof userPath !== 'string' || userPath.length === 0) {
    throw new SandboxError('Boş yol.')
  }
  // Block NUL and obvious tricks early.
  if (userPath.includes('\0')) throw new SandboxError('Yolda etibarsız simvol.')

  const resolved = path.resolve(root, userPath)
  assertInside(root, resolved)

  // If the target (or its nearest existing parent) is a symlink pointing
  // outside the root, reject it too.
  const realTarget = realpathOfNearestExisting(resolved)
  assertInside(root, realTarget)

  return resolved
}

function assertInside(root: string, candidate: string): void {
  const rel = path.relative(root, candidate)
  const escapes = rel.startsWith('..') || path.isAbsolute(rel)
  if (escapes) {
    throw new SandboxError('İşçi qovluqdan kənara giriş qadağandır: ' + candidate)
  }
}

/** Walk up until we find an existing path, realpath it, re-append the tail. */
function realpathOfNearestExisting(target: string): string {
  let current = target
  const tail: string[] = []
  // Bound the loop; paths are finite.
  for (let i = 0; i < 4096; i++) {
    try {
      const real = realpathSync(current)
      return tail.length ? path.join(real, ...tail.reverse()) : real
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return target // reached the root of the drive
      tail.push(path.basename(current))
      current = parent
    }
  }
  return target
}

// ---- Read-only helpers (safe, no confirmation needed) --------------------

export async function readTextFile(userPath: string): Promise<string> {
  const abs = safeResolve(userPath)
  return fs.readFile(abs, 'utf8')
}

export interface DirEntry {
  name: string
  path: string
  isDir: boolean
  size: number
}

export async function listDir(userPath = '.'): Promise<DirEntry[]> {
  const abs = safeResolve(userPath)
  const root = requireWorkspace()
  const entries = await fs.readdir(abs, { withFileTypes: true })
  const out: DirEntry[] = []
  for (const e of entries) {
    const full = path.join(abs, e.name)
    let size = 0
    try {
      const st = await fs.stat(full)
      size = st.size
    } catch {
      /* ignore unreadable entries */
    }
    out.push({
      name: e.name,
      path: path.relative(root, full) || e.name,
      isDir: e.isDirectory(),
      size
    })
  }
  out.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
  return out
}
