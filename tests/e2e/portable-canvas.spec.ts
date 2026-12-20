import { expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { saved, test, workspaceDraft } from './fixture'

async function download(p: Page) {
  await p.getByRole('button', { name: '캔버스 열기' }).click()
  const [file] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: '캔버스 다운로드' }).click(),
  ])
  return {
    name: file.suggestedFilename(),
    mimeType: 'application/octet-stream',
    buffer: await readFile(await file.path()),
  }
}

function generationRequests(p: Page) {
  const jobs: string[] = []
  p.on('request', (req) => {
    if (req.method() === 'POST' && /\/api\/(job|plans|runs)\b/.test(req.url())) jobs.push(req.url())
  })
  return jobs
}

test('캔버스 파일을 새 사본으로 열고 다시 읽어도 선택한 결과와 원본을 재생성하지 않는다', async ({
  ui: p,
}) => {
  const jobs = generationRequests(p)
  await p.getByLabel('시안 2').click()
  const file = await download(p)
  expect(file.name).toBe('알파인 룩북.nodeloom')
  const { workspace } = await workspaceDraft(p)
  const source = workspace.canvases[0]
  const result = source.nodes.find((n) => n.data.kind === 'generate')!.data.selected
  await p.keyboard.press('Escape')
  await p.getByLabel('시안 1').click()
  await p.locator('.crumb').click()
  const [chooser] = await Promise.all([
    p.waitForEvent('filechooser'),
    p.getByRole('button', { name: '캔버스 파일 열기' }).click(),
  ])
  expect(chooser.isMultiple()).toBe(false)
  await chooser.setFiles(file)
  await expect(p.locator('.crumb')).toHaveText(source.name + ' 2')
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
  const { workspace: after } = await workspaceDraft(p)
  expect(after.canvases).toHaveLength(2)
  const [original, copy] = after.canvases
  expect(original.id).toBe(source.id)
  expect(original.nodes.find((n) => n.data.kind === 'generate')!.data.selected).not.toBe(result)
  expect(copy.id).not.toBe(original.id)
  expect(after.active).toBe(copy.id)
  expect(copy.nodes.map((n) => n.data)).toEqual(source.nodes.map((n) => n.data))
  expect(copy.edges.map((e) => [e.source, e.target])).toEqual(source.edges.map((e) => [e.source, e.target]))
  await p.reload()
  await expect(p.locator('.crumb')).toHaveText(copy.name)
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('.nl-generate .nl-preview img')).toHaveAttribute('src', new RegExp(result!))
  expect(jobs).toEqual([])
})

for (const choosing of [false, true]) {
  test(`Select ${choosing ? '선택 대기 중' : '실행 전'}에 저장한 시안은 다시 열어도 확정 전까지 미리보기로만 쓴다`, async ({
    ui: p,
  }) => {
    const run = p.getByRole('button', { name: '전체 실행', exact: true })
    const wait = p.locator('.nl-phase.nl-choosing')
    const second = p.getByLabel('시안 2')
    await p.getByText('Select', { exact: true }).click()
    if (choosing) {
      await run.click()
      await expect(wait).toBeVisible()
    }
    await second.click()
    await expect(second).toHaveAttribute('aria-pressed', 'true')
    const file = await download(p)
    await p.keyboard.press('Escape')
    if (choosing) await p.getByText('실행 중단').click()
    await p.getByLabel('시안 1').click()

    const jobs = generationRequests(p)
    await p.locator('.editor').drop({ files: file })
    await expect(p.locator('.crumb')).toHaveText('알파인 룩북 2')
    await expect(second).toHaveAttribute('aria-pressed', 'true')
    await saved(p)
    await p.reload()
    await expect(second).toHaveAttribute('aria-pressed', 'true')
    expect(jobs).toEqual([])

    await run.click()
    await expect(wait).toBeVisible()
    await expect(second).toHaveAttribute('aria-pressed', 'true')
    await p.getByText('선택한 이미지로 계속').click()
    await expect(wait).toHaveCount(0)
    const { workspace } = await workspaceDraft(p)
    const data = workspace.canvases[1].nodes.find((n) => n.data.kind === 'generate')!.data
    expect(data.selected).toBe(data.batch![1])
  })
}

test('Select 이력의 이전 시안은 다시 볼 수 있지만 현재 실행 후보로 확정할 수 없다', async ({ ui: p }) => {
  const { workspace, save } = await workspaceDraft(p)
  const data = workspace.canvases[0].nodes.find((n) => n.data.kind === 'generate')!.data
  const [current, previous] = data.batch!
  data.batch = [current]
  await save()
  await p.reload()
  await p.getByText('Select', { exact: true }).click()
  await p.getByLabel('시안 2').click()
  const file = await download(p)
  await p.locator('input[accept=".nodeloom"]').setInputFiles(file)
  await expect(p.locator('.crumb')).toHaveText('알파인 룩북 2')
  const preview = p.locator('.nl-generate .nl-preview img')
  await expect(preview).toHaveAttribute('src', new RegExp(previous))
  await p.getByRole('button', { name: '전체 실행', exact: true }).click()
  await expect(p.locator('.nl-phase.nl-choosing')).toBeVisible()
  await expect(preview).toHaveAttribute('src', new RegExp(current))
  await p.getByText('선택한 이미지로 계속').click()
  await expect(p.locator('.nl-generate .nl-phase.nl-success')).toBeVisible()
  await expect(preview).toHaveAttribute('src', new RegExp(current))
})

test('혼합 드롭과 손상 파일은 거절하고 같은 화면에서 다시 파일을 열 수 있다', async ({ ui: p }) => {
  const file = await download(p)
  await p.keyboard.press('Escape')
  const editor = p.locator('.editor')
  const image = {
    name: 'test.webp',
    mimeType: 'image/webp',
    buffer: await readFile('public/examples/alps.webp'),
  }
  await editor.drop({ files: [image, file] })
  await expect(p.getByRole('status')).toContainText('.nodeloom')
  await expect(p.locator('.nl-image')).toHaveCount(2)
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await editor.drop({ files: { ...file, buffer: Buffer.from('broken') } })
  const dialog = p.getByRole('dialog', { name: 'Manage canvases' })
  await expect(dialog.getByRole('alert')).toContainText(/damaged|invalid/i)
  await expect(dialog.getByRole('button', { name: 'Download canvas' })).toBeEnabled()
  await expect(dialog.getByRole('button', { name: 'Open canvas file' })).toBeEnabled()
  await expect(dialog.locator('.canvas-item')).toHaveCount(1)
  await p.keyboard.press('Escape')
  await editor.drop({ files: file })
  await expect(p.locator('.crumb')).toHaveText('알파인 룩북 2')
  await editor.drop({ files: image }, { position: { x: 32, y: 24 } })
  await expect(p.locator('.nl-image')).toHaveCount(3)
})

test('열기 창을 닫은 뒤 도착한 응답이 새 작업을 덮지 않는다', async ({ ui: p }) => {
  const file = await download(p)
  let started!: () => void, respond!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  const pending = new Promise<void>((resolve) => {
    respond = resolve
  })
  await p.route('**/api/canvas/import', async (route) => {
    const response = await route.fetch()
    started()
    await pending
    await route.fulfill({ response })
  })
  await p.locator('input[accept=".nodeloom"]').setInputFiles(file)
  await ready
  await expect(p.getByRole('button', { name: '캔버스 다운로드' })).toBeDisabled()
  await expect(p.getByRole('button', { name: '캔버스 삭제' })).toBeDisabled()
  await p.keyboard.press('Escape')
  await p.locator('.crumb').click()
  await p.getByRole('button', { name: '새 캔버스' }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('나의 새 작업')
  await p.getByRole('button', { name: '만들기', exact: true }).click()
  respond()
  await saved(p)
  await p.reload()
  await expect(p.locator('.crumb')).toHaveText('나의 새 작업')
  expect((await workspaceDraft(p)).workspace.canvases.map((c) => c.name)).toEqual([
    '알파인 룩북',
    '나의 새 작업',
  ])
})

test('다른 창에서 저장한 뒤 파일을 열면 원래 편집본과 실행 취소 기록을 유지한다', async ({ ui: p }) => {
  await p.getByLabel('시안 2').click()
  const file = await download(p)
  const { workspace, save } = await workspaceDraft(p)
  workspace.canvases[0].name = '다른 창의 작업'
  await save()
  await p.locator('input[accept=".nodeloom"]').setInputFiles(file)
  await expect(p.getByRole('dialog').getByRole('alert')).toContainText('다른 창')
  await p.keyboard.press('Escape')
  await expect(p.locator('.crumb')).toHaveText('알파인 룩북')
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
  await p.keyboard.press('Control+z')
  await expect(p.getByLabel('시안 1')).toHaveAttribute('aria-pressed', 'true')
  await p.reload()
  await expect(p.locator('.crumb')).toHaveText('다른 창의 작업')
})

test('파일의 작업공간 저장이 거절되면 사본으로 전환하지 않고 다시 열 수 있다', async ({ ui: p }) => {
  const file = await download(p)
  await saved(p)
  const savePath = '**/api/workspace'
  await p.route(savePath, async (route) => {
    if (!route.request().headers()['x-canvas-import']) return route.continue()
    await route.fulfill({
      status: 413,
      json: { error: '작업 데이터는 16MB까지 보낼 수 있습니다. 캔버스 크기를 줄이세요.' },
    })
  })
  const upload = p.locator('input[accept=".nodeloom"]')
  await upload.setInputFiles(file)
  await expect(p.getByRole('dialog').getByRole('alert')).toContainText('16MB')
  await expect(p.locator('.crumb')).toHaveText('알파인 룩북')
  await expect(p.locator('.canvas-item')).toHaveCount(1)
  await p.unroute(savePath)
  await upload.setInputFiles(file)
  await expect(p.locator('.crumb')).toHaveText('알파인 룩북 2')
  await p.reload()
  await expect(p.locator('.crumb')).toHaveText('알파인 룩북 2')
})

test('저장 응답이 유실돼도 다음 편집이 이미 저장된 사본을 지우지 않는다', async ({ ui: p }) => {
  await p.getByLabel('시안 2').click()
  const file = await download(p)
  const url = '**/api/workspace'
  await p.route(url, async (route) => {
    if (!route.request().headers()['x-canvas-import']) return route.continue()
    const stored = await route.fetch()
    expect(stored.status()).toBe(200)
    await route.fulfill({ response: stored, json: { saved: true } })
  })
  await p.locator('input[accept=".nodeloom"]').setInputFiles(file)
  await expect(p.getByRole('dialog').getByRole('alert')).toContainText('저장 결과')
  await p.unroute(url)
  await p.keyboard.press('Escape')
  await expect(p.locator('.crumb')).toHaveText('알파인 룩북')
  await p.getByLabel('시안 1').click()
  await expect(p.locator('.saved')).toHaveText('저장 충돌')
  await p.reload()
  await expect(p.locator('.crumb')).toHaveText('알파인 룩북 2')
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
})
