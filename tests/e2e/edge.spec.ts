import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'

/**
 * Edge-case behaviour that does NOT need a valid API key:
 *  - sending with no keys configured must surface a clear error (fallback chain
 *    exhausts and the UI shows the NO_MODEL / final error), never a silent hang.
 *  - the artifact panel shows its empty state.
 * (Offline banner and rate-limit backoff are validated manually / with keys —
 *  they depend on runtime network state.)
 */

let app: ElectronApplication
let win: Page
const MAIN = path.resolve(__dirname, '../../out/main/index.js')

test.beforeAll(async () => {
  if (!fs.existsSync(MAIN)) test.skip(true, 'Əvvəlcə `npm run build` işlət.')
  app = await electron.launch({ args: [MAIN] })
  win = await app.firstWindow()
  await win.waitForSelector('[data-testid="composer-input"]', { timeout: 30000 })
})
test.afterAll(async () => {
  await app?.close()
})

test('açar olmadan göndərəndə aydın xəta göstərilir (səssiz asma yoxdur)', async () => {
  await win.getByTestId('composer-input').fill('Test mesajı — açar yoxdur')
  await win.getByTestId('send-btn').click()
  // Either a toast or an error assistant bubble should appear within the timeout.
  const errorBubble = win.locator('.msg.assistant.error, .toast.error')
  await expect(errorBubble.first()).toBeVisible({ timeout: 45000 })
  await win.screenshot({ path: 'test-results/05-no-key-error.png' })
})

test('artifact paneli boş vəziyyət göstərir', async () => {
  await expect(win.getByTestId('artifact-panel')).toContainText(/Artifact/)
})
