import { readFile } from 'node:fs/promises'
import { expect, type Page } from '@playwright/test'
import { test, saved } from './fixture'
import { block, wire } from '../../src/canvas/graph'
import type { Asset, Canvas, Job, Workspace } from '../../shared/model'

const endpoint = (page: Page, name: string) => new URL('/api/' + name, page.url()).href
async function readWorkspace(page: Page): Promise<Workspace> {
  return (await page.request.get(endpoint(page, 'workspace'))).json()
}

async function seed(page: Page, edit: (canvas: Canvas, w: Workspace) => void) {
  await saved(page)
  const w = await readWorkspace(page)
  const canvas = w.canvases[0]
  delete canvas.viewport
  edit(canvas, w)
  const response = await page.request.put(endpoint(page, 'workspace'), { data: w })
  expect(response.ok()).toBe(true)
  return canvas
}

async function mockGeneration(page: Page, failAt?: number) {
  const calls: Job[] = []
  const assets: Asset[] = await (await page.request.get(endpoint(page, 'assets'))).json()
  await page.route('**/api/status', async (route) => {
    const status = await (await route.fetch()).json()
    await route.fulfill({ json: { ...status, key: true } })
  })
  await page.route('**/api/job', async (route) => {
    const job: Job = route.request().postDataJSON()
    calls.push(job)
    if (calls.length === failAt) {
      await route.fulfill({ status: 503, json: { error: '테스트 생성 실패' } })
      return
    }
    await route.fulfill({ json: { assets: assets.slice(0, job.count) } })
  })
  await page.reload()
  await expect(page.locator('.nl-generate').first()).toBeVisible()
  return calls
}

const generate = (p: Page) => p.getByRole('button', { name: '이미지 생성', exact: true }).click()
const approve = (p: Page) => p.getByRole('button', { name: '실행', exact: true }).click()
const all = (p: Page) => p.getByRole('button', { name: '전체 실행', exact: true }).click()

test('작업공간 응답이 잘리면 기존 Canvas와 템플릿을 유지하고 다시 읽을 수 있다', async ({ ui: p }) => {
  await seed(p, (canvas, w) => {
    canvas.name = '저장된 작업'
    w.canvases.push({ ...canvas, id: 'other', name: '다른 작업' })
    w.templates = [{ id: 'test', name: '보존할 템플릿', nodes: [], edges: [] }]
  })
  const before = await readWorkspace(p)
  const writes: string[] = []
  p.on('request', (r) => {
    if (r.url() === endpoint(p, 'workspace') && r.method() !== 'GET') writes.push(r.method())
  })
  await p.route(
    '**/api/workspace',
    async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"canvases":[' }),
    { times: 1 },
  )
  await p.reload()
  await expect(p.locator('.nl-generate').or(p.getByText('다시 시도', { exact: true }))).toBeVisible()
  expect(writes).toEqual([])
  expect(await readWorkspace(p)).toEqual(before)
  await p.getByText('다시 시도', { exact: true }).click()
  await expect(p.getByText('저장된 작업', { exact: true })).toBeVisible()
  await p.locator('.brand').click()
  await expect(p.getByText(/보존할 템플릿/)).toBeVisible()
})

test('비용 창 뒤에서 Shift+Tab으로 수량을 바꿀 수 없고 승인 수량만 전송한다', async ({ ui: p }) => {
  const sent = await mockGeneration(p)
  await generate(p)
  await expect(p.getByText(/예상 요청 1건 · 생성 2장/)).toBeVisible()
  for (let i = 0; i < 5; i++) await p.keyboard.press('Shift+Tab')
  await p.keyboard.type('10')
  await approve(p)
  await expect.poll(() => sent.map((job) => job.count)).toEqual([2])
})

async function changeBehindDialog(p: Page, label: string, value: string) {
  await p.locator(`select[aria-label="${label}"]`).evaluate((el, next) => {
    const select = el as HTMLSelectElement
    select.value = next
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  await approve(p)
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.locator('.toast')).toContainText('입력이 변경')
}

test('승인 대기 중 수량이 달라지면 새로 확인한 수량만 전송한다', async ({ ui: p }) => {
  const sent = await mockGeneration(p)
  await generate(p)
  await expect(p.getByText(/예상 요청 1건 · 생성 2장/)).toBeVisible()
  await changeBehindDialog(p, '생성 수', '5')
  expect(sent).toHaveLength(0)
  await generate(p)
  await expect(p.getByText(/예상 요청 1건 · 생성 5장/)).toBeVisible()
  await approve(p)
  await expect.poll(() => sent.map((job) => job.count)).toEqual([5])
})

test('승인 창은 Esc로 닫히고 예상 비용이 같은 비율 변경도 다시 확인한다', async ({ ui: p }) => {
  const sent = await mockGeneration(p)
  await p.getByLabel('화면 비율').selectOption('3:2')
  await generate(p)
  const quote = await p.getByText(/예상 요청/).innerText()
  await p.keyboard.press('Escape')
  await expect(p.getByRole('button', { name: '이미지 생성', exact: true })).toBeFocused()
  await generate(p)
  await changeBehindDialog(p, '화면 비율', '2:3')
  expect(sent).toHaveLength(0)
  await generate(p)
  await expect(p.getByText(/예상 요청/)).toHaveText(quote)
  await approve(p)
  await expect.poll(() => sent.map((job) => job.ratio)).toEqual(['2:3'])
})

function compareScene(c: Canvas) {
  const [a, b] = c.nodes
  const compare = block('compare', 345, 130)
  const generator = block('generate', 850, 150, { text: '연필 드로잉' })
  c.nodes = [a, b, compare, generator]
  c.edges = [wire(a, compare.id), wire(b, compare.id), wire(compare, generator.id)]
}

test('Compare 선택을 연결 해제하면 하위 노드만 실행해도 새 선택이 필요하다', async ({ ui: p }) => {
  const scene = await seed(p, compareScene)
  const sent = await mockGeneration(p)
  await expect(p.locator('.nl-compare .nl-pick[aria-pressed=true]')).toHaveCount(0)
  await p.locator('.nl-compare .nl-pick').nth(1).click()
  await p.getByLabel('Compare 상세 설정').click()
  await p.getByTitle('연결 해제').last().click()
  await p.locator('.inspector button[aria-label="닫기"]').click()
  await generate(p)
  await expect(p.locator('.toast').or(p.getByRole('dialog'))).toBeVisible()
  expect(await p.getByRole('dialog').count()).toBe(0)
  await expect(p.locator('.nl-compare .nl-pick[aria-pressed=true]')).toHaveCount(0)
  expect(sent).toHaveLength(0)
  await p.locator('.nl-compare .nl-pick').click()
  await generate(p)
  await approve(p)
  await expect.poll(() => sent.map((job) => job.images)).toEqual([[scene.nodes[0].data.assetId]])
})

test('Compare에서도 선택 대기 중 미리 본 후보는 중단 후 확정으로 남지 않는다', async ({ ui: p }) => {
  const c = await seed(p, compareScene)
  const sent = await mockGeneration(p)
  const second = p.getByRole('button', { name: '알프스 선택', exact: true })
  await all(p)
  await approve(p)
  await expect(p.getByText('선택 대기')).toBeVisible()
  await second.click()
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  await p.getByText('실행 중단').click()
  await expect(second).toHaveAttribute('aria-pressed', 'false')
  await saved(p)
  await p.reload()
  await all(p)
  await approve(p)
  await expect(p.getByText('선택 대기')).toBeVisible()
  expect(sent).toHaveLength(0)
  await second.click()
  await p.getByText('선택한 이미지로 계속').click()
  await expect.poll(() => sent.map((job) => job.images)).toEqual([[c.nodes[1].data.assetId]])
})

test('초기 조회가 뒤늦게 null을 반환해도 이미 저장된 작업을 덮어쓰지 않는다', async ({ ui: p }) => {
  await seed(p, (c) => {
    c.name = '먼저 생성한 작업'
  })
  const before = await readWorkspace(p)
  await p.route(
    '**/api/workspace',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
    { times: 1 },
  )
  await p.reload()
  await expect(p.locator('.nl-generate').or(p.getByText('다시 시도', { exact: true }))).toBeVisible()
  expect((await readWorkspace(p)).active).toBe(before.active)
  await p.getByText('다시 시도', { exact: true }).click()
  await expect(p.getByText('먼저 생성한 작업', { exact: true })).toBeVisible()
})

function addChild(c: Canvas) {
  const source = c.nodes.find((n) => n.data.kind === 'generate')!
  const child = block('generate', 1280, 95, { text: '다음 장면' })
  c.nodes.push(child)
  c.edges.push(wire(source, child.id))
  return source
}

test('Select에서 미리 본 뒤 중단하고 다시 열면 확정 전에는 다음 작업을 보내지 않는다', async ({ ui: p }) => {
  const c = await seed(p, addChild)
  const source = c.nodes.find((n) => n.data.kind === 'generate')!
  const calls = await mockGeneration(p)
  await p.getByText('Select', { exact: true }).first().click()
  await all(p)
  await approve(p)
  await expect(p.getByText('선택 대기')).toBeVisible()
  await p.getByLabel('시안 2').click()
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
  await p.getByText('실행 중단').click()
  await saved(p)
  await p.reload()
  await all(p)
  await approve(p)
  await expect(p.getByText('선택 대기').or(p.getByText('실행이 완료되었습니다.'))).toBeVisible()
  expect(calls).toHaveLength(0)
  await p.getByLabel('시안 2').click()
  await p.getByText('선택한 이미지로 계속').click()
  await expect.poll(() => calls.map((job) => job.images)).toEqual([[source.data.batch![1]]])
})

for (const sample of [false, true]) {
  test(`All 부분 실패 후 ${sample ? '예제 노드의 이미지 생성' : '새 노드의 전체 실행'}으로 남은 요청만 보낸다`, async ({
    ui: p,
  }) => {
    const c = await seed(p, (c) => {
      const source = addChild(c)
      source.data.mode = 'all'
      if (sample) {
        const child = c.nodes.at(-1)!
        child.data = { ...source.data, mode: 'auto', stale: true, text: child.data.text }
      }
    })
    const [first, second] = c.nodes.find((n) => n.data.kind === 'generate')!.data.batch!
    const calls = await mockGeneration(p, 2)
    await all(p)
    await expect(p.getByText(/예상 요청 2건/)).toBeVisible()
    await approve(p)
    await expect(p.getByRole('status')).toContainText('테스트 생성 실패')
    await saved(p)
    await p.reload()
    const node = p.locator('.nl-generate').last()
    const force = node.getByLabel('다시 생성', { exact: true })
    await expect(force).toHaveCount(1)
    await force.click()
    await expect(p.getByText(/예상 요청 2건/)).toBeVisible()
    await p.keyboard.press('Escape')
    if (sample) await node.getByRole('button', { name: '이미지 생성', exact: true }).click()
    else await all(p)
    expect(await p.getByText(/예상 요청/).innerText()).toContain('예상 요청 1건')
    await approve(p)
    await expect(p.getByRole('status')).toContainText('실행이 완료')
    expect(calls.map((job) => job.images)).toEqual([[first], [second], [second]])
    await force.click()
    await expect(p.getByText(/예상 요청 2건/)).toBeVisible()
    await approve(p)
    await expect
      .poll(() => calls.map((job) => job.images))
      .toEqual([[first], [second], [second], [first], [second]])
  })
}

test('이미지 교체 도중 대상을 삭제해도 끊어진 연결 없이 다른 작업을 실행한다', async ({ ui: p }) => {
  await seed(p, (c) => {
    c.nodes.push(block('image', 1290, 65, { assetId: c.nodes[0].data.assetId, title: '삭제할 이미지' }))
  })
  const calls = await mockGeneration(p)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await p.route('**/api/assets', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const reply = await route.fetch()
    await gate
    await route.fulfill({ response: reply })
  })
  const upload = p.waitForResponse(
    (r) => r.url() === endpoint(p, 'assets') && r.request().method() === 'POST',
  )
  try {
    await p
      .locator('.nl-image input[type=file]')
      .last()
      .setInputFiles({
        name: 'ridge.webp',
        mimeType: 'image/webp',
        buffer: await readFile('public/examples/ridge.webp'),
      })
    await p.getByText('삭제할 이미지', { exact: true }).click({ button: 'right' })
    await p.locator('.pop').getByText('삭제', { exact: true }).click()
    await expect(p.locator('.nl-image')).toHaveCount(2)
  } finally {
    release()
  }
  const response = await upload
  expect(response.ok()).toBe(true)
  await response.finished()
  await saved(p)
  const c = (await readWorkspace(p)).canvases[0]
  expect(c.edges.filter((e) => !c.nodes.some((n) => n.id === e.target))).toHaveLength(0)
  await p.reload()
  await expect(p.locator('.nl-image')).toHaveCount(2)
  await p.locator('.library-btn').click()
  await expect(p.locator('.assets .photo').filter({ hasText: 'ridge' })).toBeVisible()
  await p.keyboard.press('Escape')
  await generate(p)
  await approve(p)
  await expect.poll(() => calls.length).toBe(1)
})
