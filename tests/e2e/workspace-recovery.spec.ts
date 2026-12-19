import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { block } from '../../src/canvas/graph'
import type { Workspace } from '../../shared/model'
import { saved, test } from './fixture'

test.use({
  subscription: {
    catalog: async () => ({
      models: [
        { id: 'test', label: 'Test', efforts: ['low'], defaultEffort: 'low', isDefault: true, vision: true },
      ],
    }),
    generate: async ({ kind }) =>
      kind === 'assistant'
        ? { images: [], text: '초안 문장' }
        : { images: [await readFile('public/examples/alps.webp', 'base64')] },
  },
})

test('서버에 저장된 후 응답을 잃어도 최신 편집이 저장된다', async ({ ui: p }) => {
  await saved(p)
  let first = true
  await p.route('**/api/workspace', async (route) => {
    if (route.request().method() !== 'PUT' || !first) return route.continue()
    first = false
    expect((await route.fetch()).status()).toBe(200)
    await route.abort()
  })
  const count = p.getByLabel('생성 수').first()
  await count.selectOption('3')
  await expect(p.locator('.saved')).toContainText('저장 실패')
  await count.selectOption('4')
  await p.locator('.saved').click()
  await saved(p)
  await p.reload()
  await expect(count).toHaveValue('4')
})

test('다른 노드 편집을 되돌리고 다시 실행해도 나중에 도착한 결과는 유지한다', async ({ ui: p }) => {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const response = await p.request.get(url)
  const w: Workspace = await response.json()
  const a = block('generate', 0, 0, { text: 'first', count: 1, mode: 'auto' })
  const b = block('generate', 500, 0, { text: 'second', count: 2 })
  Object.assign(w.canvases[0], { nodes: [a, b], edges: [] })
  expect(
    (
      await p.request.put(url, {
        data: w,
        headers: { 'X-Workspace-Revision': response.headers()['x-workspace-revision'] },
      })
    ).ok(),
  ).toBe(true)
  await p.reload()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await p.route('**/api/runs', async (route) => {
    await pending
    await route.continue()
  })
  await p.locator('.nl-generate').first().locator('.nl-action').click()
  await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
  const count = p.getByLabel('생성 수').last()
  try {
    await count.selectOption('3')
    await saved(p)
  } finally {
    release()
  }
  await expect(p.locator('.nl-success').first()).toBeVisible()
  const read = async (): Promise<Workspace> => (await p.request.get(url)).json()
  const batch = (await read()).canvases[0].nodes[0].data.batch
  expect(batch).toHaveLength(1)
  for (const [title, expected] of [
    ['실행 취소', '2'],
    ['다시 실행', '3'],
  ]) {
    await p.getByTitle(title, { exact: true }).click()
    await expect(count).toHaveValue(expected)
    await saved(p)
    expect((await read()).canvases[0].nodes[0].data.batch).toEqual(batch)
  }
})

test('이전 작업공간을 복사해도 현재 문서의 버전과 실행 방식이 유지된다', async ({ ui: p }) => {
  const url = new URL('/api/workspace', p.url()).href
  const w: Workspace = await (await p.request.get(url)).json()
  const original = w.canvases[0].name
  w.canvases[0].name = '예전 작업'
  await p.route('**/api/workspace/previous', (route) => route.fulfill({ json: w }))
  await p.route('**/api/workspace', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'x-previous-workspace': '1' } })
  })
  await p.reload()
  await p.locator('.brand').click()
  await p.getByRole('button', { name: '이전 캔버스 보기' }).click()
  await p.getByRole('button', { name: '예전 작업', exact: true }).click()
  await saved(p)
  const next: Workspace = await (await p.request.get(url)).json()
  expect(next.canvases.map((c) => c.name)).toEqual([original, '예전 작업 복사본'])
  expect(next.active).not.toBe(w.active)
  await p.reload()
  await expect(p.locator('.queue-toggle')).toBeVisible()
})

test('Assistant의 이전 텍스트 응답을 노드 상세 설정에서 다시 읽는다', async ({ ui: p }) => {
  const url = new URL('/api/workspace', p.url()).href
  const response = await p.request.get(url)
  const w: Workspace = await response.json()
  const a = block('assistant', 0, 0, { text: '예시 문장' })
  Object.assign(w.canvases[0], { nodes: [a], edges: [] })
  expect(
    (
      await p.request.put(url, {
        data: w,
        headers: { 'X-Workspace-Revision': response.headers()['x-workspace-revision'] },
      })
    ).ok(),
  ).toBe(true)
  await p.reload()
  const node = p.locator('.nl-assistant')
  await node.locator('.nl-action').click()
  await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
  await expect(p.locator('.nl-success')).toBeVisible()
  await node.getByTitle('상세 설정', { exact: true }).click()
  const row = p.locator('.inspector details').first()
  await row.locator('summary').click()
  await expect(row.getByText('초안 문장', { exact: true })).toBeVisible()
})
