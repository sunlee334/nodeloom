import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Workspace } from '../../shared/model'
import { block } from '../../src/canvas/graph'
import { saved, test } from './fixture'

const base = {
  id: 'text',
  label: 'Text',
  efforts: ['low'],
  defaultEffort: 'low',
  isDefault: true,
  vision: false,
}

test.use({
  subscription: {
    catalog: async () => ({
      models: [base, { ...base, id: 'vision', label: 'Vision', isDefault: false, vision: true }],
    }),
    generate: async ({ model, count }) => {
      expect(model).toBe('vision')
      return { images: Array(count).fill(await readFile('public/examples/alps.webp', 'base64')) }
    },
  },
})

test('참조가 있으면 이미지 미지원 기본 모델을 표시하고 실행 전에 차단한다', async ({ ui: p }) => {
  const picker = p.getByLabel('이미지 생성 모델', { exact: true })
  await expect(picker).toHaveAttribute('aria-invalid', 'true')
  await expect(picker).toHaveValue('')
  await expect(picker.locator('option[value="text"]')).toBeDisabled()
  const plans: string[] = []
  p.on('request', (req) => {
    if (req.url().endsWith('/api/plans')) plans.push(req.url())
  })
  await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
  await expect(p.locator('.toast')).toContainText('이미지 입력을 지원하는 모델')
  expect(plans).toHaveLength(0)
  await picker.selectOption('vision')
  await expect(picker).not.toHaveAttribute('aria-invalid', 'true')
})

test('다른 노드의 사라진 GPT 설정을 유지한 채 생성한다', async ({ ui: p }) => {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const response = await p.request.get(url)
  const workspace: Workspace = await response.json()
  const c = workspace.canvases[0]
  c.nodes.push(block('assistant', 450, 900, { text: 'sample', gpt: { model: 'gone' } }))
  const put = await p.request.put(url, {
    data: workspace,
    headers: { 'X-Workspace-Revision': response.headers()['x-workspace-revision'] },
  })
  expect(put.ok()).toBe(true)
  await p.reload()
  await p.getByLabel('이미지 생성 모델', { exact: true }).selectOption('vision')
  await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
  await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
  await expect(p.locator('.nl-generate .nl-preview img')).toHaveAttribute('alt', '시안 1')
  await saved(p)
  const after: Workspace = await (await p.request.get(url)).json()
  expect(after.canvases[0].nodes.at(-1)?.data.gpt?.model).toBe('gone')
})
