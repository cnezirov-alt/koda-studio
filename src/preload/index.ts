import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '@shared/ipc'
import type { KodaApi, ChatEventPayload } from '@shared/api'
import type { VideoGenEvent } from '@shared/types'

const api: KodaApi = {
  appInfo: () => ipcRenderer.invoke(IPC.appInfo),
  getConfig: () => ipcRenderer.invoke(IPC.configGet),
  setConfigOverride: (patch) => ipcRenderer.invoke(IPC.configSetOverride, patch),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
  openPath: (p) => ipcRenderer.invoke(IPC.openPath, p),

  pickWorkspace: () => ipcRenderer.invoke(IPC.workspacePick),
  getWorkspace: () => ipcRenderer.invoke(IPC.workspaceGet),

  fs: {
    list: (p) => ipcRenderer.invoke(IPC.fsList, p ?? '.'),
    read: (p) => ipcRenderer.invoke(IPC.fsRead, p),
    write: (p, content) => ipcRenderer.invoke(IPC.fsWrite, { path: p, content }),
    writeMany: (files) => ipcRenderer.invoke(IPC.fsWriteMany, files),
    delete: (p) => ipcRenderer.invoke(IPC.fsDelete, p)
  },

  oplog: {
    list: () => ipcRenderer.invoke(IPC.oplogList),
    undo: (id) => ipcRenderer.invoke(IPC.oplogUndo, id)
  },

  keys: {
    status: () => ipcRenderer.invoke(IPC.keysStatus),
    set: (provider, value) => ipcRenderer.invoke(IPC.keysSet, { provider, value }),
    delete: (provider) => ipcRenderer.invoke(IPC.keysDelete, provider)
  },

  providers: {
    addCustom: (input) => ipcRenderer.invoke(IPC.providerAddCustom, input),
    removeCustom: (id) => ipcRenderer.invoke(IPC.providerRemoveCustom, id)
  },

  autoApprove: {
    get: () => ipcRenderer.invoke(IPC.autoApproveGet),
    set: (v) => ipcRenderer.invoke(IPC.autoApproveSet, v)
  },

  history: {
    list: () => ipcRenderer.invoke(IPC.historyList),
    create: (segment, title) => ipcRenderer.invoke(IPC.historyCreate, { segment, title }),
    rename: (id, title) => ipcRenderer.invoke(IPC.historyRename, { id, title }),
    delete: (id) => ipcRenderer.invoke(IPC.historyDelete, id),
    messages: (conversationId) => ipcRenderer.invoke(IPC.historyMessages, conversationId),
    addMessage: (m) => ipcRenderer.invoke(IPC.historyAddMessage, m)
  },

  orchestration: {
    usage: () => ipcRenderer.invoke(IPC.orchestrationUsage)
  },

  video: {
    routing: () => ipcRenderer.invoke(IPC.videoRouting),
    generate: (a) => ipcRenderer.invoke(IPC.videoGenerate, a),
    cancel: (requestId) => ipcRenderer.invoke(IPC.videoCancel, requestId),
    onEvent: (cb) => {
      const listener = (_e: unknown, payload: { requestId: string; event: VideoGenEvent }) => cb(payload)
      ipcRenderer.on(IPC.videoEvent, listener)
      return () => ipcRenderer.removeListener(IPC.videoEvent, listener)
    }
  },
  shell: { run: (command) => ipcRenderer.invoke(IPC.shellRun, command) },
  connection: { status: () => ipcRenderer.invoke(IPC.connectionStatus) },

  chat: {
    send: (a) => ipcRenderer.invoke(IPC.chatSend, a),
    cancel: (requestId) => ipcRenderer.invoke(IPC.chatCancel, requestId),
    onEvent: (cb) => {
      const listener = (_e: unknown, payload: ChatEventPayload) => cb(payload)
      ipcRenderer.on(IPC.chatEvent, listener)
      return () => ipcRenderer.removeListener(IPC.chatEvent, listener)
    }
  },

  onConnectionChange: (cb) => {
    const listener = (_e: unknown, s: { online: boolean }) => cb(s)
    ipcRenderer.on(IPC.connectionChanged, listener)
    return () => ipcRenderer.removeListener(IPC.connectionChanged, listener)
  }
}

contextBridge.exposeInMainWorld('koda', api)
