import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  workers: 1,
  reporter: 'line',
  use: {
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || (existsSync(macChrome) ? macChrome : undefined),
    },
  },
  timeout: 25000,
  expect: { timeout: 5000 },
})
