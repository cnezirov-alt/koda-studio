import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'

let app: ElectronApplication
let win: Page

const MAIN = path.resolve(__dirname, '../../out/main/index.js')

test.beforeAll(async () => {
  if (!fs.existsSync(MAIN)) {
    test.skip(true, 'Əvvəlcə `npm run build` işlət (out/ yoxdur).')
  }
  app = await electron.launch({ args: [MAIN] })
  win = await app.firstWindow()
  await win.waitForSelector('[data-testid="composer-input"]', { timeout: 30000 })
})

test.afterAll(async () => {
  await app?.close()
})

test('əsas UI render olunur (3 panel)', async () => {
  await expect(win.getByTestId('sidebar')).toBeVisible()
  await expect(win.getByTestId('chat-view')).toBeVisible()
  await expect(win.getByTestId('artifact-panel')).toBeVisible()
  await win.screenshot({ path: 'test-results/01-main.png' })
})

test('seqmentlər arasında keçid', async () => {
  await win.getByTestId('seg-coding').click()
  await expect(win.getByTestId('seg-coding')).toHaveClass(/active/)
  await win.getByTestId('seg-video').click()
  await expect(win.getByTestId('video-panel')).toBeVisible()
  await win.screenshot({ path: 'test-results/02-video.png' })
  await win.getByTestId('seg-chat').click()
})

test('mesaj yazmaq mümkündür', async () => {
  const input = win.getByTestId('composer-input')
  await input.fill('Salam, necəsən?')
  await expect(win.getByTestId('send-btn')).toBeEnabled()
  await win.screenshot({ path: 'test-results/03-typed.png' })
})

test('settings və about açılır', async () => {
  await win.getByTestId('settings-btn').click()
  await expect(win.getByTestId('settings-modal')).toBeVisible()
  await expect(win.getByText(/Məxfilik/)).toBeVisible()
  await win.screenshot({ path: 'test-results/04-settings.png' })
  await win.keyboard.press('Escape').catch(() => undefined)
  await win.locator('.modal-backdrop').click({ position: { x: 5, y: 5 } })
})
