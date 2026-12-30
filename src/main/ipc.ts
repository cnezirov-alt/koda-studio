import { app, BrowserWindow, dialog, ipcMain, net, shell as electronShell } from 'electron'
import path from 'node:path'
import { IPC } from '@shared/ipc'
import type { ChatMessage, ChatStreamEvent, OutgoingMessage, SegmentId } from '@shared/types'
import { BRANDING } from '@shared/branding'
import {
  getConfig,
  saveLocalOverride,
  addCustomProvider,
  removeCustomProvider,
  type CustomProviderInput
} from './config/configManager'
import { setWorkspace, getWorkspace, listDir, readTextFile } from './security/sandbox'
import { writeFile, writeMany, deleteFile, type FileOpDeps } from './security/fileOps'
import { runCommand } from './security/shell'
import { readLog, restore } from './security/opLog'
import { setKey, deleteKey, keyStatus, encryptionAvailable } from './security/keyStore'
import { clearModelCache } from './providers/registry'
import { streamChat } from './providers/chat'
import { runAgent } from './providers/agent'
import { decideVideoRouting } from './providers/video'
import { generateVideo, type VideoGenEvent } from './providers/videoGen'
import { history, historyBackendName } from './db/history'

let autoApprove = false // default OFF (security requirement)
const cancelSet = new Set<string>()

function win(): BrowserWindow | null {
  return BrowserWindow.getAllWindows()[0] ?? null
}

async function confirm(req: { title: string; message: string; affected: string[] }): Promise<boolean> {
  const w = win()
  const detail =
    req.affected.length > 20
      ? req.affected.slice(0, 20).join('\n') + `\n… +${req.affected.length - 20} daha`
      : req.affected.join('\n')
  const opts = {
    type: 'warning' as const,
    buttons: ['Ləğv et', 'Təsdiqlə'],
    defaultId: 0,
    cancelId: 0,
    title: req.title,
    message: req.message,
    detail
  }
  const { response } = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
  return response === 1
}

function deps(): FileOpDeps {
  return { confirm, autoApprove: () => autoApprove }
}

export function registerIpc(): void {
  ipcMain.handle(IPC.appInfo, () => ({
    branding: BRANDING,
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome,
    historyBackend: historyBackendName(),
    encryptionAvailable: encryptionAvailable(),
    platform: process.platform
  }))

  ipcMain.handle(IPC.configGet, () => getConfig())
  ipcMain.handle(IPC.configSetOverride, async (_e, patch: unknown) => {
    await saveLocalOverride(patch)
    return getConfig()
  })

  // Open a provider's key page in the OS browser — only known key-page hosts.
  ipcMain.handle(IPC.openExternal, (_e, url: string) => {
    const cfg = getConfig()
    const allowed = new Set<string>()
    for (const p of Object.values(cfg.providers)) {
      try {
        allowed.add(new URL(p.keyPageUrl).hostname)
      } catch {
        /* skip */
      }
    }
    let host = ''
    try {
      host = new URL(url).hostname
    } catch {
      return false
    }
    if (![...allowed].some((h) => host === h || host.endsWith('.' + h))) return false
    void electronShell.openExternal(url)
    return true
  })

  // Open a local file (generated video) in the OS — only inside workspace/userData.
  ipcMain.handle(IPC.openPath, async (_e, filePath: string) => {
    const norm = (s: string): string => path.normalize(s).toLowerCase()
    const roots = [getWorkspace(), app.getPath('userData'), app.getPath('videos')].filter(Boolean) as string[]
    if (!roots.some((r) => norm(filePath).startsWith(norm(r)))) return false
    const err = await electronShell.openPath(filePath)
    return err === ''
  })

  ipcMain.handle(IPC.workspacePick, async () => {
    const w = win()
    const res = await dialog.showOpenDialog(w!, {
      title: 'İşçi qovluq seç',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return { path: getWorkspace() }
    const root = setWorkspace(res.filePaths[0])
    return { path: root }
  })
  ipcMain.handle(IPC.workspaceGet, () => ({ path: getWorkspace() }))

  ipcMain.handle(IPC.fsList, (_e, p: string) => listDir(p))
  ipcMain.handle(IPC.fsRead, (_e, p: string) => readTextFile(p))
  ipcMain.handle(IPC.fsWrite, (_e, a: { path: string; content: string }) =>
    writeFile(a.path, a.content, deps())
  )
  ipcMain.handle(IPC.fsWriteMany, (_e, files: Array<{ path: string; content: string }>) =>
    writeMany(files, deps())
  )
  ipcMain.handle(IPC.fsDelete, (_e, p: string) => deleteFile(p, deps()))

  ipcMain.handle(IPC.oplogList, () => readLog())
  ipcMain.handle(IPC.oplogUndo, (_e, id: string) => restore(id))

  ipcMain.handle(IPC.keysStatus, () => {
    const cfg = getConfig()
    return keyStatus(Object.values(cfg.providers).map((p) => p.keyRef))
  })
  ipcMain.handle(IPC.keysSet, async (_e, a: { provider: string; value: string }) => {
    await setKey(a.provider, a.value)
    clearModelCache() // stale (often empty) model lists must not survive a key change
  })
  ipcMain.handle(IPC.keysDelete, async (_e, provider: string) => {
    await deleteKey(provider)
    clearModelCache()
  })

  // ---- Custom providers ----
  ipcMain.handle(IPC.providerAddCustom, async (_e, input: CustomProviderInput) => {
    const { id, keyRef } = await addCustomProvider(input)
    if (input.apiKey) await setKey(keyRef, input.apiKey)
    clearModelCache()
    return { ok: true, id, config: getConfig() }
  })
  ipcMain.handle(IPC.providerRemoveCustom, async (_e, id: string) => {
    const keyRef = await removeCustomProvider(id)
    if (keyRef) await deleteKey(keyRef)
    clearModelCache()
    return { ok: Boolean(keyRef), config: getConfig() }
  })

  ipcMain.handle(IPC.autoApproveGet, () => autoApprove)
  ipcMain.handle(IPC.autoApproveSet, (_e, v: boolean) => {
    autoApprove = Boolean(v)
    return autoApprove
  })

  // ---- History ----
  ipcMain.handle(IPC.historyList, () => history().listConversations())
  ipcMain.handle(IPC.historyCreate, (_e, a: { segment: SegmentId; title: string }) =>
    history().createConversation(a.segment, a.title)
  )
  ipcMain.handle(IPC.historyRename, (_e, a: { id: string; title: string }) =>
    history().renameConversation(a.id, a.title)
  )
  ipcMain.handle(IPC.historyDelete, (_e, id: string) => history().deleteConversation(id))
  ipcMain.handle(IPC.historyMessages, (_e, id: string) => history().getMessages(id))
  ipcMain.handle(
    IPC.historyAddMessage,
    (_e, m: { conversationId: string; role: ChatMessage['role']; content: string; model?: string; provider?: string }) =>
      history().addMessage(m)
  )

  // ---- Video routing + generation ----
  ipcMain.handle(IPC.videoRouting, () => decideVideoRouting(getConfig()))
  ipcMain.handle(IPC.videoCancel, (_e, requestId: string) => {
    cancelSet.add(requestId)
    return true
  })
  ipcMain.handle(
    IPC.videoGenerate,
    async (_e, a: { requestId: string; provider: string; prompt: string }) => {
      const w = win()
      const emit = (event: VideoGenEvent) => w?.webContents.send(IPC.videoEvent, { requestId: a.requestId, event })
      try {
        await generateVideo(getConfig(), a.provider, a.prompt, emit, () => cancelSet.has(a.requestId))
      } finally {
        cancelSet.delete(a.requestId)
      }
      return true
    }
  )

  // ---- Shell ----
  ipcMain.handle(IPC.shellRun, (_e, command: string) => runCommand(command, deps()))

  // ---- Connection status ----
  ipcMain.handle(IPC.connectionStatus, () => ({ online: net.isOnline() }))

  // ---- Orchestration usage (Settings indicator) ----
  ipcMain.handle(IPC.orchestrationUsage, async () => {
    const { usageSnapshot, orchestrationEnabled } = await import('./providers/rateLimiter')
    return { enabled: orchestrationEnabled(), usage: usageSnapshot() }
  })

  // ---- Chat streaming ----
  ipcMain.handle(IPC.chatCancel, (_e, requestId: string) => {
    cancelSet.add(requestId)
    return true
  })
  ipcMain.handle(
    IPC.chatSend,
    async (
      _e,
      a: { requestId: string; segment: Exclude<SegmentId, 'video'>; messages: OutgoingMessage[] }
    ) => {
      const w = win()
      const emit = (event: ChatStreamEvent) => {
        w?.webContents.send(IPC.chatEvent, { requestId: a.requestId, event })
      }
      const isCancelled = () => cancelSet.has(a.requestId)
      try {
        // Coding is agentic (can read/write files + run commands in the workspace);
        // chat/design are plain streaming.
        const result =
          a.segment === 'coding'
            ? await runAgent(getConfig(), a.messages, deps(), emit, isCancelled)
            : await streamChat(getConfig(), a.segment, a.messages, emit, isCancelled)
        return result
      } finally {
        cancelSet.delete(a.requestId)
      }
    }
  )
}

/** Poll connectivity and push changes to the renderer. */
export function startConnectionMonitor(): void {
  let last = net.isOnline()
  setInterval(() => {
    const now = net.isOnline()
    if (now !== last) {
      last = now
      win()?.webContents.send(IPC.connectionChanged, { online: now })
    }
  }, 4000)
}

