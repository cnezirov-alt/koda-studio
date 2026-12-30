import { defineConfig } from '@playwright/test'

/**
 * Electron E2E. The app must be built first (`npm run build`) so out/main/index.js
 * exists. Tests launch the real Electron app and drive the UI.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    screenshot: 'on',
    trace: 'retain-on-failure'
  }
})
