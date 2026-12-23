import { test as base, expect, type Page } from '@playwright/test'
import express from 'express'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { createApp } from '../../server/app'
import type { ReelEngines } from '../../server/reels/engines'
import type { Subscription } from '../../server/subscription'
import type { Workspace } from '../../shared/model'

export const test = base.extend<{ ui: Page; subscription?: Subscription; reels?: ReelEngines }>({
  subscription: [undefined, { option: true }],
  reels: [undefined, { option: true }],
  ui: async ({ page, subscription, reels }, use) => {
    const dir = await mkdtemp(join(tmpdir(), 'nodeloom-e2e-'))
    delete process.env.OPENAI_API_KEY
    const server = createApp(dir, subscription, reels).use(express.static('dist')).listen(0, '127.0.0.1')
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(5500)
    try {
      await once(server, 'listening')
      await page.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port)
      await expect(page.locator('.nl-generate')).toBeVisible()
      await use(page)
      expect(errors).toEqual([])
    } finally {
      await page.close()
      server.closeAllConnections()
      server.close()
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  },
})

export async function saved(p: Page) {
  await expect(p.locator('.saved')).toHaveText('저장됨')
}

export async function workspaceDraft(p: Page) {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const response = await p.request.get(url)
  await expect(response).toBeOK()
  const revision = response.headers()['x-workspace-revision']
  expect(revision).toBeTruthy()
  const workspace: Workspace = await response.json()
  async function save() {
    const result = await p.request.put(url, {
      data: workspace,
      headers: { 'X-Workspace-Revision': revision },
    })
    await expect(result).toBeOK()
  }
  return { workspace, save }
}
