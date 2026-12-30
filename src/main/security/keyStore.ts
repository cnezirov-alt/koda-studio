import { app, safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'

/**
 * API keys are NEVER hardcoded and NEVER written in plaintext. They are
 * encrypted with the OS keychain via Electron safeStorage (DPAPI on Windows)
 * and stored in the app's userData folder — outside the user's workspace and
 * outside the repo.
 */

function secretsFile(): string {
  return path.join(app.getPath('userData'), 'secrets.enc')
}

type Store = Record<string, string> // keyRef -> base64(ciphertext)

let cache: Store | null = null

export function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

async function load(): Promise<Store> {
  if (cache) return cache
  try {
    const raw = await fs.readFile(secretsFile(), 'utf8')
    cache = JSON.parse(raw) as Store
  } catch {
    cache = {}
  }
  return cache
}

async function persist(store: Store): Promise<void> {
  cache = store
  await fs.mkdir(path.dirname(secretsFile()), { recursive: true })
  await fs.writeFile(secretsFile(), JSON.stringify(store), { encoding: 'utf8', mode: 0o600 })
}

export async function setKey(ref: string, plaintext: string): Promise<void> {
  if (!encryptionAvailable()) {
    throw new Error(
      'OS şifrələməsi əlçatan deyil (safeStorage). Açar təhlükəsiz saxlanıla bilməz.'
    )
  }
  const store = await load()
  if (!plaintext) {
    delete store[ref]
  } else {
    const cipher = safeStorage.encryptString(plaintext)
    store[ref] = cipher.toString('base64')
  }
  await persist(store)
}

export async function getKey(ref: string): Promise<string | null> {
  const store = await load()
  const b64 = store[ref]
  if (!b64) return null
  if (!encryptionAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(b64, 'base64'))
  } catch {
    return null
  }
}

export async function hasKey(ref: string): Promise<boolean> {
  const store = await load()
  return Boolean(store[ref])
}

export async function deleteKey(ref: string): Promise<void> {
  const store = await load()
  delete store[ref]
  await persist(store)
}

export async function keyStatus(refs: string[]): Promise<Record<string, boolean>> {
  const store = await load()
  const out: Record<string, boolean> = {}
  for (const r of refs) out[r] = Boolean(store[r])
  return out
}
