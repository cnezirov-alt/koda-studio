import { app } from 'electron'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { Conversation, SegmentId, StoredMessage } from '@shared/types'

/**
 * Local chat history. Primary backend is SQLite (better-sqlite3) stored in
 * %APPDATA%/Koda Studio/history.db — never uploaded anywhere. If the native
 * module isn't compiled on this machine, we transparently fall back to a JSON
 * file so the app still works. Storage lives OUTSIDE the user's workspace.
 */

export interface HistoryStore {
  backend: 'sqlite' | 'json'
  createConversation(segment: SegmentId, title: string): Conversation
  listConversations(): Conversation[]
  renameConversation(id: string, title: string): void
  deleteConversation(id: string): void
  addMessage(m: Omit<StoredMessage, 'id' | 'createdAt'>): StoredMessage
  getMessages(conversationId: string): StoredMessage[]
}

let store: HistoryStore | null = null

function dbFile(): string {
  return path.join(app.getPath('userData'), 'history.db')
}
function jsonFile(): string {
  return path.join(app.getPath('userData'), 'history.json')
}

export async function initHistory(): Promise<HistoryStore> {
  try {
    const mod = await import('better-sqlite3')
    const Database = (mod.default ?? mod) as unknown as new (p: string) => any
    store = createSqliteStore(new Database(dbFile()))
    console.log('[history] SQLite backend aktiv.')
  } catch (e) {
    console.warn('[history] better-sqlite3 yüklənmədi, JSON fallback:', (e as Error).message)
    store = createJsonStore()
  }
  return store
}

export function history(): HistoryStore {
  if (!store) throw new Error('History initial edilməyib.')
  return store
}

// ---- SQLite backend ------------------------------------------------------

function createSqliteStore(db: any): HistoryStore {
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      segment TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversationId TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      model TEXT,
      provider TEXT,
      createdAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversationId);
  `)
  return {
    backend: 'sqlite',
    createConversation(segment, title) {
      const now = Date.now()
      const c: Conversation = { id: crypto.randomUUID(), title, segment, createdAt: now, updatedAt: now }
      db.prepare(
        'INSERT INTO conversations (id,title,segment,createdAt,updatedAt) VALUES (?,?,?,?,?)'
      ).run(c.id, c.title, c.segment, c.createdAt, c.updatedAt)
      return c
    },
    listConversations() {
      return db.prepare('SELECT * FROM conversations ORDER BY updatedAt DESC').all() as Conversation[]
    },
    renameConversation(id, title) {
      db.prepare('UPDATE conversations SET title=?, updatedAt=? WHERE id=?').run(title, Date.now(), id)
    },
    deleteConversation(id) {
      db.prepare('DELETE FROM messages WHERE conversationId=?').run(id)
      db.prepare('DELETE FROM conversations WHERE id=?').run(id)
    },
    addMessage(m) {
      const full: StoredMessage = { ...m, id: crypto.randomUUID(), createdAt: Date.now() }
      db.prepare(
        'INSERT INTO messages (id,conversationId,role,content,model,provider,createdAt) VALUES (?,?,?,?,?,?,?)'
      ).run(full.id, full.conversationId, full.role, full.content, full.model ?? null, full.provider ?? null, full.createdAt)
      db.prepare('UPDATE conversations SET updatedAt=? WHERE id=?').run(full.createdAt, full.conversationId)
      return full
    },
    getMessages(conversationId) {
      return db
        .prepare('SELECT * FROM messages WHERE conversationId=? ORDER BY createdAt ASC')
        .all(conversationId) as StoredMessage[]
    }
  }
}

// ---- JSON fallback backend ----------------------------------------------

interface JsonData {
  conversations: Conversation[]
  messages: StoredMessage[]
}

function createJsonStore(): HistoryStore {
  const file = jsonFile()
  let data: JsonData = { conversations: [], messages: [] }
  if (existsSync(file)) {
    try {
      data = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      /* corrupt -> start fresh */
    }
  }
  const flush = () => writeFileSync(file, JSON.stringify(data), 'utf8')
  return {
    backend: 'json',
    createConversation(segment, title) {
      const now = Date.now()
      const c: Conversation = { id: crypto.randomUUID(), title, segment, createdAt: now, updatedAt: now }
      data.conversations.push(c)
      flush()
      return c
    },
    listConversations() {
      return [...data.conversations].sort((a, b) => b.updatedAt - a.updatedAt)
    },
    renameConversation(id, title) {
      const c = data.conversations.find((x) => x.id === id)
      if (c) {
        c.title = title
        c.updatedAt = Date.now()
        flush()
      }
    },
    deleteConversation(id) {
      data.conversations = data.conversations.filter((c) => c.id !== id)
      data.messages = data.messages.filter((m) => m.conversationId !== id)
      flush()
    },
    addMessage(m) {
      const full: StoredMessage = { ...m, id: crypto.randomUUID(), createdAt: Date.now() }
      data.messages.push(full)
      const c = data.conversations.find((x) => x.id === full.conversationId)
      if (c) c.updatedAt = full.createdAt
      flush()
      return full
    },
    getMessages(conversationId) {
      return data.messages
        .filter((m) => m.conversationId === conversationId)
        .sort((a, b) => a.createdAt - b.createdAt)
    }
  }
}

export function historyBackendName(): string {
  return store?.backend ?? 'none'
}
