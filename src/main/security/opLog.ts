import { app } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { OpLogEntry } from '@shared/types'

/**
 * Reversible journal for file mutations. Before any overwrite or delete we copy
 * the current bytes into userData/backups and append an entry to oplog.json so
 * the user can undo. Backups live OUTSIDE the workspace so an "undo" is always
 * possible even after the workspace file is gone.
 */

const MAX_LOG = 1000

function backupsDir(): string {
  return path.join(app.getPath('userData'), 'backups')
}
function logFile(): string {
  return path.join(app.getPath('userData'), 'oplog.json')
}

/** Copy existing file bytes to a backup; returns backup path or undefined if the file didn't exist. */
export async function backupIfExists(absPath: string): Promise<string | undefined> {
  let data: Buffer
  try {
    data = await fs.readFile(absPath)
  } catch {
    return undefined // nothing to back up (new file)
  }
  await fs.mkdir(backupsDir(), { recursive: true })
  const tag = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
  const bpath = path.join(backupsDir(), `${tag}-${path.basename(absPath)}.bak`)
  await fs.writeFile(bpath, data)
  return bpath
}

export async function readLog(): Promise<OpLogEntry[]> {
  try {
    return JSON.parse(await fs.readFile(logFile(), 'utf8')) as OpLogEntry[]
  } catch {
    return []
  }
}

export async function append(entry: Omit<OpLogEntry, 'id' | 'ts'>): Promise<OpLogEntry> {
  const log = await readLog()
  const full: OpLogEntry = { ...entry, id: crypto.randomUUID(), ts: Date.now() }
  log.push(full)
  if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG)
  await fs.mkdir(path.dirname(logFile()), { recursive: true })
  await fs.writeFile(logFile(), JSON.stringify(log, null, 2), 'utf8')
  return full
}

/** Restore the backup referenced by a log entry back to its original path. */
export async function restore(id: string): Promise<boolean> {
  const log = await readLog()
  const entry = log.find((e) => e.id === id)
  if (!entry || !entry.restorable) return false
  if (entry.op === 'write' || entry.op === 'delete') {
    if (!entry.backupPath) {
      // A 'write' that created a brand-new file has no backup: undo = delete it.
      if (entry.op === 'write') {
        try {
          await fs.rm(entry.path)
          return true
        } catch {
          return false
        }
      }
      return false
    }
    const data = await fs.readFile(entry.backupPath)
    await fs.mkdir(path.dirname(entry.path), { recursive: true })
    await fs.writeFile(entry.path, data)
    return true
  }
  return false
}
