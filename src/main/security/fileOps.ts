import { promises as fs } from 'node:fs'
import path from 'node:path'
import { safeResolve, getWorkspace } from './sandbox'
import { backupIfExists, append } from './opLog'
import type { FsOpResult } from '@shared/types'

/**
 * All mutating filesystem access goes through here. Rules enforced:
 *  - path stays inside the workspace (via safeResolve)
 *  - existing bytes are backed up before overwrite/delete (via opLog)
 *  - DELETE always needs confirmation
 *  - BULK write (> BULK_THRESHOLD files in one op) needs confirmation
 *  - the auto-approve toggle (default OFF) can waive confirmation
 */

export const BULK_THRESHOLD = 10

export type ConfirmFn = (req: {
  title: string
  message: string
  affected: string[]
}) => Promise<boolean>

export interface FileOpDeps {
  confirm: ConfirmFn
  autoApprove: () => boolean
}

export async function writeFile(
  rel: string,
  content: string,
  _deps: FileOpDeps
): Promise<FsOpResult> {
  const root = getWorkspace()
  if (!root) return { ok: false, error: 'İşçi qovluq seçilməyib.' }
  let abs: string
  try {
    abs = safeResolve(rel)
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
  const backupPath = await backupIfExists(abs)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, content, 'utf8')
  await append({ op: 'write', path: abs, backupPath, restorable: true })
  return { ok: true, path: path.relative(root, abs) }
}

export async function writeMany(
  files: Array<{ path: string; content: string }>,
  deps: FileOpDeps
): Promise<FsOpResult> {
  const root = getWorkspace()
  if (!root) return { ok: false, error: 'İşçi qovluq seçilməyib.' }

  // Validate all paths up-front — reject the whole batch if any escapes.
  const resolved: Array<{ abs: string; content: string }> = []
  for (const f of files) {
    try {
      resolved.push({ abs: safeResolve(f.path), content: f.content })
    } catch (e) {
      return { ok: false, error: `${f.path}: ${(e as Error).message}` }
    }
  }

  const needsConfirm = files.length > BULK_THRESHOLD && !deps.autoApprove()
  const affected = resolved.map((r) => path.relative(root, r.abs))
  if (needsConfirm) {
    const ok = await deps.confirm({
      title: 'Kütləvi yazılma təsdiqi',
      message: `${files.length} fayl yaradılacaq/dəyişdiriləcək. Davam edilsin?`,
      affected
    })
    if (!ok) return { ok: false, error: 'İstifadəçi imtina etdi.', requiresConfirm: true, affected }
  }

  for (const r of resolved) {
    const backupPath = await backupIfExists(r.abs)
    await fs.mkdir(path.dirname(r.abs), { recursive: true })
    await fs.writeFile(r.abs, r.content, 'utf8')
    await append({ op: 'write', path: r.abs, backupPath, restorable: true })
  }
  return { ok: true, affected }
}

export async function deleteFile(rel: string, deps: FileOpDeps): Promise<FsOpResult> {
  const root = getWorkspace()
  if (!root) return { ok: false, error: 'İşçi qovluq seçilməyib.' }
  let abs: string
  try {
    abs = safeResolve(rel)
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
  const relPath = path.relative(root, abs)
  if (!deps.autoApprove()) {
    const ok = await deps.confirm({
      title: 'Fayl silinməsi təsdiqi',
      message: `Bu fayl silinəcək: ${relPath}. Davam edilsin?`,
      affected: [relPath]
    })
    if (!ok) return { ok: false, error: 'İstifadəçi imtina etdi.', requiresConfirm: true, affected: [relPath] }
  }
  const backupPath = await backupIfExists(abs)
  await fs.rm(abs, { recursive: false, force: false })
  await append({ op: 'delete', path: abs, backupPath, restorable: Boolean(backupPath) })
  return { ok: true, path: relPath }
}
