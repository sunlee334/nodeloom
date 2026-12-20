import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { requestPreview } from '../../shared/graph/engine'
import { guideCatalog } from '../../src/character/catalog'
import { characterGraph } from '../../src/character/graph'
import { block, wire } from '../../src/canvas/graph'
import { test, workspaceDraft } from './fixture'

async function original(p: Page, name: string, width: number, height: number, background: string) {
  const buffer = await sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer()
  const response = await p.request.post(new URL('/api/assets', p.url()).href, {
    multipart: { file: { name, mimeType: 'image/png', buffer } },
  })
  await expect(response).toBeOK()
  return (await response.json()).id as string
}

async function guides(p: Page, count: number) {
  const { workspace, save } = await workspaceDraft(p)
  const canvas = workspace.canvases[0]
  const assetIds = canvas.nodes.filter((n) => n.data.kind === 'image').map((n) => n.data.assetId!)
  const [first, second] = canvas.nodes.find((n) => n.data.kind === 'generate')!.data.batch!
  const graph = characterGraph({ mode: 'guide', assetIds, prompt: '', items: guideCatalog().slice(0, count) })
  const nodes = graph.nodes.filter((node) => node.data.kind === 'generate')
  for (const node of nodes) Object.assign(node.data, { batch: [first, second], selected: second })
  Object.assign(canvas, graph, { viewport: undefined })
  return { canvas, nodes, first, second, assetIds, save }
}

test('같은 기준에서 완료한 컷만 원본 비율로 PNG에 담고 선택한 원본도 따로 저장한다', async ({ ui: p }) => {
  const { canvas, nodes, first, second, assetIds, save } = await guides(p, 6)
  const portrait = await original(p, 'portrait.png', 400, 1200, '#ff0000')
  const wide = await original(p, 'wide.png', 1200, 300, '#0000ff')
  Object.assign(nodes[0].data, { batch: [first, portrait], selected: portrait })
  Object.assign(nodes[1].data, { batch: [wide], selected: wide })
  nodes[2].data.stale = true
  nodes[3].data.batch = [first]
  nodes[4].data.selected = undefined
  const other = characterGraph({ mode: 'guide', assetIds, prompt: '', items: [guideCatalog()[0]] })
  Object.assign(other.nodes.find((n) => n.data.kind === 'generate')!.data, {
    batch: [second],
    selected: second,
  })
  for (const node of other.nodes) node.position.x += 3500
  canvas.nodes.push(...other.nodes)
  canvas.edges.push(
    ...other.edges,
    wire(
      other.nodes.find((n) => n.data.kind === 'prompt')!,
      nodes[5].id,
    ),
  )
  await save()
  await p.reload()
  const open = p.getByRole('button', { name: '비교표 보기' })
  await expect(open.first()).toBeVisible()
  const requests: string[] = []
  p.on('request', (r) => {
    if (r.method() === 'POST') requests.push(r.url())
  })
  await open.first().click()
  const dialog = p.getByRole('dialog', { name: '인물 가이드 비교표' })
  const photos = dialog.getByRole('img')
  await expect(photos).toHaveCount(2)
  await expect(photos.first()).toHaveAttribute('src', '/api/assets/' + portrait)
  await expect(photos.last()).toHaveAttribute('src', '/api/assets/' + wide)
  for (const node of nodes.slice(0, 2)) await expect(dialog.getByText(node.data.title)).toBeVisible()
  const file = p.waitForEvent('download')
  await dialog.getByRole('button', { name: /F00.*원본 저장/ }).click()
  expect((await file).suggestedFilename()).toBe('portrait.png')
  const sheet = p.waitForEvent('download')
  await dialog.getByRole('button', { name: 'PNG 비교표 저장' }).click()
  const png = sharp(await (await sheet).path())
  const { width, height, format } = await png.metadata()
  expect(format).toBe('png')
  const { data, info } = await png.removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const pixel = (x: number, y: number) => {
    const offset = (Math.floor(y * height) * width + Math.floor(x * width)) * info.channels
    return [...data.subarray(offset, offset + 3)]
  }
  expect(pixel(0.25, 0.5)).toEqual([255, 0, 0])
  expect(pixel(0.75, 0.5)).toEqual([0, 0, 255])
  expect(pixel(0.1, 0.5)).toEqual(pixel(0, 0))
  expect(pixel(0.75, 0.1)).toEqual(pixel(0, 0))
  const labels = data.subarray(Math.ceil(0.93 * height) * width * info.channels)
  expect(labels.some((channel) => channel < 100)).toBeTruthy()
  expect(requests).toEqual([])
})

test('같은 프롬프트에서도 고정 원본이나 생성 당시의 입력 순서가 다른 컷을 제외한다', async ({ ui: p }) => {
  const { canvas, nodes, first, second, save } = await guides(p, 10)
  const batch = block('generate', -430, 0, { mode: 'all', batch: [first, second], selected: first })
  const prompt = canvas.nodes.find((node) => node.data.kind === 'prompt')!
  canvas.nodes.push(batch)
  canvas.edges.push(wire(batch, prompt.id))
  for (const node of nodes) node.data.pinnedInput = first
  nodes[8].data.pinnedInput = second
  for (const node of [nodes[0], nodes[9]]) {
    const { images, text } = requestPreview(canvas, node.id)
    if (node === nodes[9]) images.reverse()
    node.data.signature = JSON.stringify([{ kind: 'generate', images, prompt: text }])
  }
  await save()
  await p.reload()
  const open = p.getByRole('button', { name: '비교표 보기' })
  await open.first().click()
  const dialog = p.getByRole('dialog')
  await expect(dialog.getByRole('img')).toHaveCount(8)
  await expect(dialog.getByRole('button', { name: '다음 페이지' })).toHaveCount(0)
  await expect(dialog.getByText(nodes[7].data.title)).toBeVisible()
  await p.keyboard.press('Escape')
  await open.nth(8).click()
  await expect(dialog.getByRole('img')).toHaveCount(1)
  await expect(dialog.getByText(nodes[8].data.title)).toBeVisible()
})

test('새 장면에는 선택한 컷과 이미지 멘션만 뺀 고정 문장을 전달한다', async ({ ui: p }) => {
  const { canvas, nodes, first, second, save } = await guides(p, 2)
  nodes[0].data.selected = first
  const [a, b] = canvas.nodes.filter((node) => node.data.kind === 'image')
  const prompt = canvas.nodes.find((node) => node.data.kind === 'prompt')!
  prompt.data.text = `  @[${a.id}]둥근 이마  @[literal]\n@[${b.id}]짙은 홍채  `
  prompt.data.literalMentions = ['literal']
  await save()
  await p.reload()
  await p.getByRole('button', { name: '비교표 보기' }).last().click()
  const dialog = p.getByRole('dialog')
  await dialog.getByRole('button', { name: '새 장면에 사용 · 1/15' }).click()
  const traits = '  둥근 이마  @[literal]\n짙은 홍채  '
  await expect(dialog.getByLabel('고정 프롬프트')).toHaveValue(traits)
  await dialog.getByLabel('새 장면 설명').fill('산책하는 모습')
  await dialog.getByRole('button', { name: '새 장면 노드 추가' }).click()
  const { workspace } = await workspaceDraft(p)
  const graph = workspace.canvases[0]
  const scene = graph.nodes.find((node) => node.data.character === 'scene')!
  const request = requestPreview(graph, scene.id)
  expect(request.images).toEqual([second])
  expect(request.text).toContain(traits.trim())
})

test('좁은 화면에서 8컷씩 이동하고 원본 오류가 있는 페이지는 저장하지 않는다', async ({ ui: p }) => {
  const { nodes, first, save } = await guides(p, 9)
  nodes[8].data.selected = first
  await save()
  await p.reload()
  await p.getByLabel('인터페이스 언어').selectOption('en')
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await p.route('**/api/assets/' + first, async (route) => {
    await pending
    await route.fulfill({ status: 404 })
  })
  await p.getByRole('button', { name: 'View contact sheet' }).first().click()
  await p.setViewportSize({ width: 390, height: 780 })
  const dialog = p.getByRole('dialog', { name: 'Character contact sheet' })
  await expect(dialog.getByRole('img')).toHaveCount(8)
  expect(await dialog.locator('.dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  const download = dialog.getByRole('button', { name: /Save.*PNG/ })
  await expect(download).toBeEnabled()
  try {
    await dialog.getByRole('button', { name: 'Next page' }).click()
    await expect(dialog.getByRole('img')).toHaveCount(1)
    await expect(dialog.getByText(nodes[8].data.title)).toBeVisible()
    await expect(dialog.getByRole('status')).toContainText('Loading')
    await expect(download).toBeDisabled()
  } finally {
    release()
  }
  await expect(dialog.getByRole('alert')).toContainText('original')
  await expect(download).toBeDisabled()
  await dialog.getByRole('button', { name: 'Previous page' }).click()
  await expect(download).toBeEnabled()
  const sheet = p.waitForEvent('download')
  await download.click()
  expect((await sheet).suggestedFilename()).toMatch(/-1\.png$/)
})
