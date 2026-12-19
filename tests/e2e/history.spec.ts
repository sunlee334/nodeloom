import { expect, type Page } from '@playwright/test'
import { test, saved } from './fixture'
import { inputs } from '../../shared/graph/engine'
import { block, wire } from '../../src/canvas/graph'
import type { Asset, Canvas, Workspace } from '../../shared/model'
import type { HistoryIndex, Recipe } from '../../shared/history'

const url = (p: Page, path: string) => new URL('/api/' + path, p.url()).href
const studio = (p: Page) => p.getByRole('dialog', { name: 'Result Studio' })
const button = (p: Page, name: string) => studio(p).getByRole('button', { name, exact: true })
const openStudio = (p: Page) => p.getByRole('button', { name: 'Result Studio', exact: true }).click()
const chosen = (c: Canvas) => c.nodes.find((n) => n.data.kind === 'generate')!.data.selected

async function read<T>(p: Page, path: string): Promise<T> {
  const response = await p.request.get(url(p, path))
  expect(response.ok()).toBe(true)
  return response.json()
}

async function workspace(p: Page) {
  await saved(p)
  return read<Workspace>(p, 'workspace')
}

function countJobs(p: Page) {
  let sent = 0
  p.on('request', (r) => {
    if (r.url() === url(p, 'job')) sent++
  })
  return () => sent
}

async function saveVersion(p: Page, name: string) {
  await openStudio(p)
  await button(p, '캔버스 버전').click()
  await studio(p).getByLabel('버전 이름').fill(name)
  const saved = p.waitForResponse(url(p, 'versions'))
  await button(p, '버전 저장').click()
  expect((await saved).ok()).toBe(true)
  await expect(
    studio(p)
      .getByRole('button', { name: new RegExp(name) })
      .first(),
  ).toBeVisible()
}

test('원본을 열 수 있는 결과에만 확대 커서를 표시한다', async ({ ui: p }) => {
  await openStudio(p)
  const original = button(p, '원본 보기')
  await expect(original).toHaveCSS('cursor', 'zoom-in')
  await original.click()
  const viewer = p.getByRole('dialog', { name: '원본 보기' })
  await expect(viewer).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await p.keyboard.press('Escape')
  await saveVersion(p, '이미지 포함')
  const preview = studio(p).locator('.studio-photo img')
  await expect(preview).toBeVisible()
  await expect(preview).not.toHaveCSS('cursor', 'zoom-in')
})

test('이미지 없는 캔버스 버전은 마우스를 올리기 전에도 기본 아이콘이 보인다', async ({ ui: p }) => {
  await p.getByRole('button', { name: '캔버스 열기' }).click()
  await p.getByText('새 캔버스', { exact: true }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('초안')
  await p.getByText('만들기', { exact: true }).click()
  await p.getByRole('button', { name: '프롬프트 작성' }).click()
  await saveVersion(p, '프롬프트만 저장')
  await p.mouse.move(0, 0)
  const placeholder = studio(p).locator('.studio-photo > svg')
  await expect(placeholder).toBeVisible()
  await expect(placeholder).toHaveCSS('opacity', '1')
  await expect(placeholder).not.toHaveCSS('cursor', 'zoom-in')
})

test('수동 버전은 변경 전의 선택과 뷰포트를 별도 캔버스로 복원하고 출발 버전을 기록한다', async ({
  ui: p,
}) => {
  const sent = countJobs(p)
  await p.getByLabel('시안 2').click()
  await saveVersion(p, '룩북 1차')
  await expect(studio(p).getByText('알파인 룩북', { exact: true })).toHaveCount(2)
  const { versions } = await read<HistoryIndex>(p, 'history')
  expect(versions).toHaveLength(1)
  const snapshot = await read<Canvas>(p, 'versions/' + versions[0].id)
  await p.keyboard.press('Escape')
  await p.getByLabel('시안 1').click()
  const original = (await workspace(p)).canvases[0]
  expect(chosen(original)).not.toBe(chosen(snapshot))
  await p.reload()
  await openStudio(p)
  await button(p, '캔버스 버전').click()
  await button(p, '새 캔버스로 열기').click()
  await expect(studio(p)).toHaveCount(0)
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
  const w = await workspace(p)
  expect(w.canvases).toHaveLength(2)
  const branch = w.canvases[1]
  expect(w.active).toBe(branch.id)
  expect(w.canvases[0].nodes).toEqual(original.nodes)
  expect(branch.versionId).toBe(versions[0].id)
  expect(branch.viewport).toEqual(snapshot.viewport)
  expect(branch.nodes.some((n) => original.nodes.some((old) => old.id === n.id))).toBe(false)
  await saveVersion(p, '표정 변경')
  const next = await read<HistoryIndex>(p, 'history')
  expect(next.versions[0].parentId).toBe(versions[0].id)
  expect(await read(p, 'versions/' + versions[0].id)).toEqual(snapshot)
  expect(sent()).toBe(0)
})

test('로컬 확대 결과에서 원본을 오가고 당시 경로를 한 번에 추가 및 취소하거나 최신 입력으로 분기한다', async ({
  ui: p,
}) => {
  const w = await workspace(p)
  const source = w.canvases[0]
  delete source.viewport
  const up = block('upscale', 1280, 0)
  const gen = source.nodes.find((n) => n.data.kind === 'generate')!
  source.nodes.push(up, block('note', 500, 640, { text: '관련 없는 메모' }))
  source.edges.push(wire(gen, up.id))
  expect((await p.request.put(url(p, 'workspace'), { data: w })).ok()).toBe(true)
  const sent = countJobs(p)
  await p.reload()
  await p.getByText('확대하기', { exact: true }).click()
  await expect(p.locator('.nl-upscale .nl-dim')).toHaveText('1250 × 1250', { timeout: 14000 })
  await p.getByLabel('시안 2').click()
  const before = (await workspace(p)).canvases[0]
  const { recipes } = await read<HistoryIndex>(p, 'history')
  expect(recipes).toHaveLength(1)
  expect(recipes[0].job.images).toEqual([chosen(source)])
  expect(recipes[0].hasGraph).toBe(true)
  const assets = await read<Asset[]>(p, 'assets')
  const name = (id: string) => assets.find((a) => a.id === id)!.name
  await p.locator('.nl-upscale .nl-preview').hover()
  await p.locator('.nl-upscale').getByLabel('Result Studio에서 보기').click()
  await button(p, '참조 1 · ' + name(chosen(source)!)).click()
  await button(p, '파생 1 · ' + name(recipes[0].outputs[0])).click()
  for (const label of ['관련 노드와 연결', '생성 당시', '현재 캔버스'])
    await expect(button(p, label)).toHaveAttribute('aria-pressed', 'true')
  await button(p, '복원하기').click()
  await expect(p.locator('.react-flow__node')).toHaveCount(11)
  const restored = (await workspace(p)).canvases[0]
  expect(restored.edges).toHaveLength(8)
  const added = restored.nodes.slice(before.nodes.length)
  expect(added.every((n) => n.position.x > up.position.x + 280)).toBe(true)
  expect(added.find((n) => n.data.kind === 'generate')?.data.selected).toBe(chosen(source))
  expect(added.find((n) => n.data.kind === 'upscale')?.data.selected).toBe(recipes[0].outputs[0])
  await p.keyboard.press('Meta+z')
  await expect(p.locator('.react-flow__node')).toHaveCount(6)
  expect((await workspace(p)).canvases[0].nodes.map((n) => n.data)).toEqual(before.nodes.map((n) => n.data))
  await openStudio(p)
  await button(p, '최신 입력').click()
  await button(p, '새 캔버스').click()
  await button(p, '복원하기').click()
  await expect(p.locator('.react-flow__node')).toHaveCount(5)
  const branch = (await workspace(p)).canvases[1]
  expect(chosen(branch)).toBe(chosen(before))
  expect(sent()).toBe(1)
  expect((await read<HistoryIndex>(p, 'history')).recipes).toHaveLength(1)
})

test('과거 요청은 실제 프롬프트와 이미지 순서만 복원하며 복사와 복원에 요청 비용이 들지 않는다', async ({
  ui: p,
}) => {
  const source = (await workspace(p)).canvases[0]
  const images = source.nodes
    .filter((n) => n.data.assetId)
    .map((n) => n.data.assetId!)
    .reverse()
  const prompt = '@[Spring] 창가에 앉아 미소 짓는 모습. @배경 (이미지 1) @인물 (이미지 2)'
  const recipe: Recipe = {
    job: {
      id: 'legacy',
      canvas: source.id,
      node: 'deleted',
      kind: 'generate',
      prompt,
      images,
      model: 'gpt-image-2.6-flare',
      ratio: '1:1',
      count: 1,
      quality: 'medium',
    },
    created: Date.now(),
    cost: 0.17,
    outputs: [chosen(source)!],
    hasGraph: false,
  }
  const sent = countJobs(p)
  await p.route('**/api/history', (route) => route.fulfill({ json: { recipes: [recipe], versions: [] } }))
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await openStudio(p)
  await button(p, '프롬프트 복사').click()
  await expect.poll(() => p.evaluate(() => navigator.clipboard.readText())).toBe(prompt)
  await expect(button(p, '관련 노드와 연결')).toHaveCount(0)
  await expect(studio(p)).toContainText('설정만 복원')
  await studio(p).getByLabel('결과 검색').fill('창가에 앉아')
  await expect(studio(p).locator('.studio-grid button')).toHaveCount(1)
  await button(p, '이미지 비교').click()
  const comparison = p.getByRole('dialog', { name: '전체 화면 비교' })
  await expect(comparison.locator('.nl-view img')).toHaveCount(2)
  await comparison.getByLabel('전체 화면 닫기').click()
  await expect(studio(p).getByLabel('결과 검색')).toHaveValue('창가에 앉아')
  await button(p, '새 캔버스').click()
  await button(p, '복원하기').click()
  await expect(p.locator('.react-flow__node')).toHaveCount(3)
  const branch = (await workspace(p)).canvases[1]
  expect(branch.nodes.find((n) => n.data.kind === 'generate')?.data.text).toBe(prompt)
  await expect(p.locator('.nl-generate .nl-edit')).toContainText('@[Spring]')
  await expect(p.locator('.nl-disconnected')).toHaveCount(0)
  expect(branch.edges.map((e) => branch.nodes.find((n) => n.id === e.source)!.data.assetId)).toEqual(images)
  expect(sent()).toBe(0)
})

test('검색한 결과 한 장에 비교할 참조나 다른 시안이 없으면 비교를 비활성화한다', async ({ ui: p }) => {
  const source = (await workspace(p)).canvases[0]
  const prompt = '비교 단독 결과'
  const recipe: Recipe = {
    job: { id: 'single', canvas: source.id, node: 'generator', kind: 'generate', images: [], prompt },
    created: Date.now(),
    cost: null,
    outputs: [chosen(source)!],
    hasGraph: false,
  }
  await p.route('**/api/history', (route) => route.fulfill({ json: { recipes: [recipe], versions: [] } }))
  await openStudio(p)
  const filter = studio(p).getByLabel('결과 검색')
  await filter.fill(prompt)
  await expect(studio(p).locator('.studio-grid button')).toHaveCount(1)
  await expect(button(p, '이미지 비교')).toBeDisabled()
  await filter.clear()
  await expect(button(p, '이미지 비교')).toBeEnabled()
})

test('비교 화면에서 Escape를 누르면 Result Studio로 돌아간다', async ({ ui: p }) => {
  await openStudio(p)
  await button(p, '이미지 비교').click()
  const comparison = p.getByRole('dialog', { name: '전체 화면 비교' })
  await expect(comparison).toBeVisible()
  const other = await comparison.locator('.nl-view img').nth(1).getAttribute('alt')
  await comparison.locator('.nl-pick').nth(1).click()
  await p.keyboard.press('Escape')
  await expect(comparison).toHaveCount(0)
  await expect(studio(p)).toBeVisible()
  await expect(studio(p).getByRole('heading', { name: other!, exact: true })).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(studio(p)).toHaveCount(0)
})

test('새 창에서 비교한 시안은 원본 선택을 바꾸지 않고 독립 Image로 꺼낸다', async ({ ui: p }) => {
  const sent = countJobs(p)
  const original = (await workspace(p)).canvases[0]
  await p.locator('.nl-generate .nl-preview').dblclick()
  await p.locator('.lightbox').getByText('Result Studio').click()
  await button(p, '이미지 비교').click()
  const compare = p.getByRole('dialog', { name: '전체 화면 비교' })
  const other = await compare.locator('.nl-view img').nth(1).getAttribute('alt')
  await compare.locator('.nl-pick').nth(1).click()
  await compare.getByLabel('전체 화면 닫기').click()
  await expect(studio(p).getByRole('heading', { name: other!, exact: true })).toBeVisible()
  await button(p, 'Image 노드로 꺼내기').click()
  await expect(p.locator('.nl-image')).toHaveCount(3)
  const copy = (await workspace(p)).canvases[0]
  expect(chosen(copy)).toBe(chosen(original))
  expect(copy.edges).toHaveLength(original.edges.length)
  expect(copy.nodes.at(-1)?.data.assetId).not.toBe(chosen(original))
  expect(sent()).toBe(0)
})

test('버전 저장 응답을 잃어도 재시도는 한 건이며 창이 닫히면 늦은 읽기 응답을 무시한다', async ({
  ui: p,
}) => {
  const sent = countJobs(p)
  const original = (await workspace(p)).active
  await p.route(
    '**/api/versions',
    async (route) => {
      expect((await route.fetch()).ok()).toBe(true)
      await route.fulfill({ status: 503, json: { error: '응답 유실' } })
    },
    { times: 1 },
  )
  await openStudio(p)
  await button(p, '캔버스 버전').click()
  await studio(p).getByLabel('버전 이름').fill('저장 시도')
  await button(p, '버전 저장').click()
  await expect(studio(p).getByRole('alert')).toContainText('응답 유실')
  await button(p, '버전 저장').click()
  await expect(button(p, '저장 시도')).toBeVisible()
  const { versions } = await read<HistoryIndex>(p, 'history')
  expect(versions).toHaveLength(1)
  const reading = p.waitForRequest(url(p, 'versions/' + versions[0].id))
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await p.route('**/api/versions/*', async (route) => {
    const response = await route.fetch()
    await gate
    await route.fulfill({ response })
  })
  await button(p, '새 캔버스로 열기').click()
  await reading
  await studio(p).getByLabel('닫기', { exact: true }).click()
  const finished = p.waitForEvent('requestfinished', (r) => r.url().endsWith('/versions/' + versions[0].id))
  release()
  await finished
  await p.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  const next = await workspace(p)
  expect(next.active).toBe(original)
  expect(next.canvases).toHaveLength(1)
  expect(sent()).toBe(0)
})

test('원본의 입력 연결을 바꾸면 최신 입력을 차단하고 과거 연결은 복원한다', async ({ ui: p }) => {
  const w = await workspace(p)
  const source = w.canvases[0]
  const [person, place, , target] = source.nodes
  const before = structuredClone(source)
  const snapshot = { project: 'Winter 2025', canvasName: '생성 당시 룩북', graph: before }
  const job = {
    id: 'old-run',
    node: target.id,
    canvas: source.id,
    kind: 'generate',
    count: 2,
    images: [person.data.assetId!, place.data.assetId!],
    prompt: inputs(before, target.id).text,
  }
  const history = {
    recipes: [
      {
        job,
        outputs: target.data.batch,
        created: 1,
        cost: null,
        hasGraph: true,
        project: snapshot.project,
        canvasName: snapshot.canvasName,
      },
    ],
    versions: [],
  }
  source.edges = [source.edges[1], source.edges[0], source.edges[2]]
  expect((await p.request.put(url(p, 'workspace'), { data: w })).ok()).toBe(true)
  await p.route('**/api/history', (r) => r.fulfill({ json: history }))
  await p.route('**/api/recipes/old-run', (r) => r.fulfill({ json: snapshot }))
  await p.reload()
  await openStudio(p)
  await studio(p).getByLabel('결과 검색').fill('winter 2025')
  await expect(studio(p).getByText(snapshot.canvasName, { exact: true })).toBeVisible()
  await expect(studio(p)).not.toContainText(snapshot.project)
  await expect(button(p, '최신 입력')).toBeDisabled()
  await button(p, '새 캔버스').click()
  await button(p, '복원하기').click()
  await expect(studio(p)).toHaveCount(0)
  const restored = (await workspace(p)).canvases[1]
  expect(restored.project).toBe(snapshot.project)
  expect(restored.edges[0].source).toBe(restored.nodes[0].id)
  expect(restored.nodes[2].data.text).toContain(restored.nodes[0].id)
})
