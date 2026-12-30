import { app, BrowserWindow, dialog, session, shell } from 'electron'
import path from 'node:path'
import { getConfig, loadConfig } from './config/configManager'
import { resolveCandidates } from './providers/registry'
import { initHistory } from './db/history'
import { registerIpc, startConnectionMonitor } from './ipc'
import { isAllowedUrl } from './net/allowlist'
import { BRANDING } from '@shared/branding'

const isDev = !!process.env['ELECTRON_RENDERER_URL']

function hardenSession(): void {
  const ses = session.defaultSession

  // Content-Security-Policy: only self + inline styles (Vite) in the renderer.
  // No remote script/connect origins — the renderer never talks to the network
  // directly; everything goes through IPC to the main process.
  ses.webRequest.onHeadersReceived((details, cb) => {
    cb({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          isDev
            ? "default-src 'self' 'unsafe-inline' data: blob: ws: http://localhost:*"
            : "default-src 'self' 'unsafe-inline' data: blob:"
        ]
      }
    })
  })

  // Defense in depth: block any renderer-originated request to a non-allowlisted
  // remote host. Local dev server + devtools + file/data URLs pass through.
  ses.webRequest.onBeforeRequest((details, cb) => {
    const url = details.url
    if (
      url.startsWith('file:') ||
      url.startsWith('data:') ||
      url.startsWith('blob:') ||
      url.startsWith('devtools:') ||
      (isDev && (url.startsWith('http://localhost') || url.startsWith('ws://localhost')))
    ) {
      return cb({})
    }
    if ((url.startsWith('http://') || url.startsWith('https://')) && !isAllowedUrl(url)) {
      console.warn('[net] renderer sorğusu bloklandı:', url)
      return cb({ cancel: true })
    }
    cb({})
  })
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: BRANDING.name,
    backgroundColor: '#0b0b12',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // preload needs Node built-ins via contextBridge; renderer stays isolated
      webSecurity: true,
      spellcheck: true
    }
  })

  win.once('ready-to-show', () => win.show())

  // Block in-window navigation and popups to external sites.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl && url.startsWith(devUrl)) return
    e.preventDefault()
  })

  if (isDev) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'] as string)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  return win
}

app.whenReady().then(async () => {
  // Headless provider probe (runs in the real app identity so keys decrypt).
  const diagFlags = ['--diag', '--video-test', '--agent-test', '--bench', '--agent-bench', '--limit-test', '--custom-test']
  if (diagFlags.some((f) => process.argv.includes(f))) {
    try {
      await loadConfig()
      const diag = await import('./diag')
      if (process.argv.includes('--video-test')) await diag.runVideoTest()
      else if (process.argv.includes('--agent-test')) await diag.runAgentTest()
      else if (process.argv.includes('--agent-bench')) await diag.runAgentBench()
      else if (process.argv.includes('--limit-test')) await diag.runLimitTest()
      else if (process.argv.includes('--custom-test')) await diag.runCustomTest()
      else if (process.argv.includes('--bench')) await diag.runBench()
      else await diag.runDiagnostics()
    } catch (err) {
      console.error('DIAG FAILED', err)
    }
    app.quit()
    return
  }

  try {
    await loadConfig()
    await initHistory()
    hardenSession()
    registerIpc()
    createWindow()
    startConnectionMonitor()

    // Prewarm model lists in the background so the FIRST message doesn't pay
    // the /models discovery cost (a main source of "slow first reply").
    setTimeout(() => {
      for (const seg of ['chat', 'coding', 'design'] as const) {
        void resolveCandidates(getConfig(), seg).catch(() => undefined)
      }
    }, 1200)
  } catch (err) {
    dialog.showErrorBox('Koda Studio başlatıla bilmədi', String((err as Error)?.stack ?? err))
    app.quit()
    return
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
