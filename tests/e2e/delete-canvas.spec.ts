import { expect, type Locator } from '@playwright/test'
import { empty } from '../../src/canvas/graph'
import { saved, test, workspaceDraft } from './fixture'

async function confirmDelete(button: Locator, accept = true) {
  let message = ''
  button.page().once('dialog', (dialog) => {
    if (dialog.type() === 'confirm') message = dialog.message()
    return accept ? dialog.accept() : dialog.dismiss()
  })
  await button.click()
  expect(message).not.toBe('')
  return message
}

test('검색한 동명 캔버스만 삭제하고 현재 편집을 되돌릴 수 있다', async ({ ui: p }) => {
  const { workspace, save } = await workspaceDraft(p)
  const [original] = workspace.canvases
  workspace.canvases.unshift(empty('이전 프로젝트', original.name))
  workspace.templates.push({ id: 'saved-flow', name: '보관한 흐름', nodes: [], edges: [] })
  await save()
  await p.reload()
  await p.getByLabel('시안 2').click()
  await p.locator('.crumb').click()
  const search = p.getByRole('searchbox')
  await search.fill('이전 프로젝트')
  const remove = p.getByRole('button', { name: '캔버스 삭제' })
  expect(await confirmDelete(remove, false)).toContain(original.name)
  await expect(search).toHaveValue('이전 프로젝트')
  await expect(remove).toBeVisible()
  await confirmDelete(remove)
  await expect(p.getByText('검색 결과가 없습니다.')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
  await p.getByTitle('실행 취소', { exact: true }).click()
  await expect(p.getByLabel('시안 1')).toHaveAttribute('aria-pressed', 'true')
  const { workspace: after } = await workspaceDraft(p)
  expect(after.canvases.map((c) => c.id)).toEqual([original.id])
  expect(after.active).toBe(original.id)
  expect(after.templates).toEqual(workspace.templates)
})

test('이전 저장 응답이 늦어도 현재 캔버스를 삭제하고 남은 첫 캔버스로 전환한다', async ({ ui: p }) => {
  const { workspace, save } = await workspaceDraft(p)
  const [original] = workspace.canvases
  const first = empty('', '첫 작업')
  const last = empty('', '마지막 작업')
  workspace.canvases = [first, original, last]
  await save()
  await p.reload()
  await saved(p)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = p.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/api/workspace'))
  await p.route(
    '**/api/workspace',
    async (route) => {
      const response = await route.fetch()
      await gate
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  try {
    await p.getByLabel('시안 2').click()
    await started
    await p.locator('.crumb').click()
    await p.getByRole('searchbox').fill(original.name)
    await confirmDelete(p.getByRole('button', { name: '캔버스 삭제' }))
    await expect(p.locator('.crumb')).toHaveText(first.name)
    await expect(p.getByTitle('실행 취소', { exact: true })).toBeDisabled()
  } finally {
    release()
  }
  const { workspace: after } = await workspaceDraft(p)
  expect(after.canvases.map((c) => c.id)).toEqual([first.id, last.id])
  expect(after.active).toBe(first.id)
  await p.reload()
  await expect(p.locator('.crumb')).toHaveText(first.name)
  await expect(p.getByRole('button', { name: '프롬프트 작성' })).toBeVisible()
})

test('마지막 캔버스를 지우면 새 빈 캔버스가 저장되고 버전과 이미지가 남는다', async ({ ui: p }) => {
  const { workspace } = await workspaceDraft(p)
  const [canvas] = workspace.canvases
  const version = crypto.randomUUID()
  const url = (path: string) => new URL('/api/' + path, p.url()).href
  await expect(
    await p.request.post(url('versions'), { data: { id: version, name: '보관본', canvas } }),
  ).toBeOK()
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await p.locator('.crumb').click()
  const message = await confirmDelete(p.getByRole('button', { name: 'Delete canvas' }))
  expect(message).toContain(canvas.name)
  expect(message).toMatch(/blank|empty/i)
  await expect(p.locator('.saved')).toHaveText('Saved')
  await p.reload()
  await expect(p.locator('.crumb')).toHaveText('Untitled canvas')
  await p.locator('.crumb').click()
  await expect(p.getByRole('dialog').getByRole('button', { name: 'New canvas', exact: true })).toHaveCount(1)
  const after = await (await p.request.get(url('workspace'))).json()
  expect(after.active).not.toBe(canvas.id)
  expect(after.canvases).toMatchObject([{ id: after.active, nodes: [], edges: [] }])
  await expect(await p.request.get(url('versions/' + version))).toBeOK()
  await expect(await p.request.get(url('assets/' + canvas.nodes[0].data.assetId))).toBeOK()
})
