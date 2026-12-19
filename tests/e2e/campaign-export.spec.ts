import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { saved, test } from './fixture'
import type { Workspace } from '../../shared/model'
import { block, wire } from '../../src/canvas/graph'

async function openReview(p: Page) {
  await p.locator('.brand').click()
  await p.getByRole('button', { name: '광고 검수 및 내보내기' }).click()
  return p.getByRole('dialog', { name: '광고 검수 및 내보내기' })
}

test('원본 제품과 가림 영역을 반영한 PNG를 로컬에서 내려받고 시안별로 검수한다', async ({ ui: p }) => {
  const calls: string[] = []
  p.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/(plans|runs|job)$/.test(r.url())) calls.push(r.url())
  })
  const blue = await sharp({ create: { width: 320, height: 400, channels: 3, background: 'blue' } })
    .png()
    .toBuffer()
  const red = await sharp({ create: { width: 100, height: 100, channels: 4, background: 'red' } })
    .extend({ left: 50, background: 'transparent' })
    .png()
    .toBuffer()
  const files = p.getByLabel('이미지 업로드', { exact: true })
  await files.nth(1).setInputFiles({ name: 'blue.png', mimeType: 'image/png', buffer: blue })
  await expect(p.getByRole('img', { name: 'blue', exact: true })).toBeVisible()
  await p.locator('.brand').click()
  await p.getByRole('button', { name: '인플루언서 광고 템플릿 삽입' }).click()
  await expect(files).toHaveCount(4)
  await files.last().setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: red })
  await expect(p.getByRole('img', { name: 'red', exact: true })).toBeVisible()
  await saved(p)
  const review = await openReview(p)
  const artwork = review.getByLabel('검수할 시안')
  await artwork.selectOption({ label: 'blue' })
  const face = review.getByRole('checkbox', { name: /얼굴/ })
  await face.check()
  await review.getByLabel('제품 원본 합성').check()
  const canvas = review.locator('canvas')
  const download = review.getByRole('button', { name: 'PNG 다운로드' })
  await expect(download).toBeEnabled()
  async function pixel(x: number, y: number) {
    return canvas.evaluate(
      (c: HTMLCanvasElement, [x, y]) => [...c.getContext('2d')!.getImageData(x, y, 1, 1).data],
      [x, y],
    )
  }
  expect(await pixel(540, 675)).toEqual([255, 0, 0, 255])
  expect(await pixel(425, 675)).toEqual([0, 0, 255, 255])
  const bounds = (await canvas.boundingBox())!
  await p.mouse.move(bounds.x + bounds.width * 0.47, bounds.y + bounds.height * 0.47)
  await p.mouse.down()
  await p.mouse.move(bounds.x + bounds.width * 0.53, bounds.y + bounds.height * 0.53)
  await p.mouse.up()
  expect(await pixel(540, 675)).toEqual([0, 0, 255, 255])
  async function png(height: number) {
    const event = p.waitForEvent('download')
    await download.click()
    const file = sharp(await (await event).path())
    expect(await file.metadata()).toMatchObject({ width: 1080, height, format: 'png' })
    return file
  }
  const masked = await png(1350)
  const strip = await masked
    .extract({ left: 540, top: 675, width: 61, height: 1 })
    .ensureAlpha()
    .raw()
    .toBuffer()
  expect([...strip.subarray(0, 4)]).toEqual([0, 0, 255, 255])
  expect([...strip.subarray(-4)]).toEqual([255, 0, 0, 255])
  await review.getByRole('button', { name: '가림 취소' }).click()
  expect(await pixel(540, 675)).toEqual([255, 0, 0, 255])
  await review.getByRole('button', { name: /9:16/ }).click()
  const horizontal = review.getByRole('slider', { name: '가로 위치' })
  await horizontal.press('Home')
  await review.getByRole('slider', { name: '세로 위치' }).press('End')
  expect(await pixel(200, 1919)).toEqual([255, 0, 0, 255])
  expect(await pixel(1079, 1919)).toEqual([0, 0, 255, 255])
  await horizontal.press('End')
  const portrait = await png(1920)
  const last = await portrait
    .extract({ left: 1079, top: 1919, width: 1, height: 1 })
    .ensureAlpha()
    .raw()
    .toBuffer()
  expect([...last]).toEqual([255, 0, 0, 255])
  await face.check()
  await artwork.selectOption({ label: '알파인 룩 01' })
  await expect(face).not.toBeChecked()
  const analyzer = review.getByRole('button', { name: '검수 노드 추가' })
  await expect(analyzer).toBeDisabled()
  const person = review.getByRole('combobox', { name: '인물 원본' })
  await expect(person).toHaveValue('')
  await person.selectOption({ label: '모델' })
  await review.getByRole('combobox', { name: '제품 원본' }).selectOption({ label: 'red' })
  await analyzer.click()
  await expect(p.locator('.nl-analyze')).toHaveCount(1)
  await p.locator('.nl-analyze').getByTitle('상세 설정', { exact: true }).click()
  await expect(p.locator('.inspector .compiled')).toContainText('이미지 3')
  await expect(p.locator('.inspector .compiled')).toContainText('라벨')
  expect(calls).toEqual([])
})

test('원본을 열 수 없으면 미리보기와 다운로드를 막고 다른 시안은 정상 표시한다', async ({ ui: p }) => {
  await p.route(/\/api\/assets\/sample-[0-9a-f]+$/, (route) => route.fulfill({ status: 404 }))
  const review = await openReview(p)
  const download = review.getByRole('button', { name: 'PNG 다운로드' })
  await expect(review.getByText('원본 이미지를 열 수 없습니다.')).toBeVisible()
  await expect(download).toBeDisabled()
  await expect(review.locator('canvas')).toBeHidden()
  await p.unrouteAll()
  await review.getByLabel('검수할 시안').selectOption({ label: '알프스' })
  await expect(download).toBeEnabled()
  await expect(review.locator('canvas')).toBeVisible()
})

test('갤러리에서 이전 실행의 결과를 고르면 현재 원본을 자동으로 지정하지 않는다', async ({ ui: p }) => {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const workspace: Workspace = await (await p.request.get(url)).json()
  const canvas = workspace.canvases[0]
  const ad = canvas.nodes.find((n) => n.data.kind === 'generate')!
  ad.data.batch = [ad.data.selected!]
  canvas.nodes.find((n) => n.data.role === '배경')!.data.role = '제품'
  expect((await p.request.put(url, { data: workspace })).ok()).toBe(true)
  await p.reload()
  await p.getByRole('button', { name: '시안 2', exact: true }).click()
  const review = await openReview(p)
  await expect(review.getByLabel('검수할 시안')).toHaveValue(ad.data.history![1])
  await expect(review.getByRole('combobox', { name: '인물 원본' })).toHaveValue('')
  await expect(review.getByRole('combobox', { name: '제품 원본' })).toHaveValue('')
  await expect(review.getByRole('button', { name: '검수 노드 추가' })).toBeDisabled()
})

test('화풍 사진이 다른 노드에서 제품으로 쓰여도 실제 시안에 연결한 제품 원본을 고른다', async ({ ui: p }) => {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const workspace: Workspace = await (await p.request.get(url)).json()
  const canvas = workspace.canvases[0]
  const ad = canvas.nodes.find((n) => n.data.kind === 'generate')!
  const product = canvas.nodes.find((n) => n.data.role === '배경')!
  product.data.role = '제품'
  const assetId = ad.data.batch![1]
  const style = block('image', 0, 780, { assetId, role: '화풍' })
  const merge = block('merge', 440, 780)
  const prompt = canvas.nodes.find((n) => n.data.kind === 'prompt')!
  canvas.nodes.push(style, merge, block('image', 0, 1200, { assetId, role: '제품' }))
  canvas.edges = [
    wire(style, ad.id),
    wire(prompt, merge.id),
    wire(merge, ad.id),
    ...canvas.edges.filter((e) => e.target !== ad.id),
  ]
  expect((await p.request.put(url, { data: workspace })).ok()).toBe(true)
  await p.reload()
  const review = await openReview(p)
  await expect(review.getByRole('combobox', { name: '제품 원본' })).toHaveValue(product.data.assetId!)
  await expect(review.getByRole('button', { name: '검수 노드 추가' })).toBeEnabled()
})

test('이름이 같은 생성 결과는 장면으로 구분하고 제품이 여러 개면 직접 선택한다', async ({ ui: p }) => {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const workspace: Workspace = await (await p.request.get(url)).json()
  const canvas = workspace.canvases[0]
  const ad = canvas.nodes.find((n) => n.data.kind === 'generate')!
  const [first, second] = ad.data.batch!
  for (const id of [first, second]) {
    const assetUrl = new URL('/api/assets/' + id, p.url()).href
    expect((await p.request.patch(assetUrl, { data: { name: '시안 1' } })).ok()).toBe(true)
  }
  ad.data.title = '창가'
  canvas.nodes.find((n) => n.data.role === '배경')!.data.role = '제품'
  const item = block('image', 0, 780, { assetId: second, role: '제품' })
  canvas.nodes.push(item, block('generate', 1210, 0, { title: '화보', batch: [second], selected: second }))
  canvas.edges.push(wire(item, ad.id))
  expect((await p.request.put(url, { data: workspace })).ok()).toBe(true)
  await p.reload()
  const review = await openReview(p)
  const draft = review.getByLabel('검수할 시안')
  await expect(draft.getByRole('option', { name: /창가/ })).toHaveCount(1)
  await expect(draft.getByRole('option', { name: /화보/ })).toHaveCount(1)
  await expect(review.getByRole('combobox', { name: '제품 원본' })).toHaveValue('')
})
