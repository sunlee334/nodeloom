import { expect } from '@playwright/test'
import { saved, test } from './fixture'
import { block, wire } from '../../src/canvas/graph'
import type { Workspace } from '../../shared/model'

test('참조 순서를 확인하고 원본을 확대해도 입력과 상세 설정을 유지한다', async ({ ui: p }) => {
  const inspector = p.locator('.inspector')
  const image = p.locator('.nl-image').first()
  await expect(image.locator('.nl-dim')).toBeInViewport()
  await expect(image.locator('.nl-sample')).toBeInViewport()
  await p.getByLabel('Image Generator 상세 설정').click()
  const panel = await inspector.boundingBox()
  const generator = await p.locator('.nl-generate').boundingBox()
  expect(panel!.x + panel!.width).toBeLessThan(generator!.x)
  await expect(inspector.getByRole('combobox', { name: '요청' })).toHaveCount(0)
  const refs = inspector.getByRole('list', { name: '참조 이미지' })
  await expect(refs.getByRole('button')).toHaveText([/모델/, /알프스/])
  const opener = refs.getByRole('button').first()
  await opener.click()
  const viewer = p.getByRole('dialog', { name: '원본 보기' })
  await expect(viewer.getByRole('img', { name: '모델' })).toBeVisible()
  await viewer.getByRole('button', { name: '200%' }).click()
  await expect(viewer.locator('img')).toHaveCSS('width', '1250px')
  await p.keyboard.press('0')
  await expect(viewer.getByRole('button', { name: '화면 맞춤' })).toHaveAttribute('aria-pressed', 'true')
  await p.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(opener).toBeFocused()
  await expect(p.locator('.react-flow__edge')).toHaveCount(3)
})

test('All 출력은 요청마다 참조 이미지와 복사할 프롬프트의 번호가 일치한다', async ({ ui: p }) => {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const workspace: Workspace = await (await p.request.get(url)).json()
  const canvas = workspace.canvases[0]
  delete canvas.viewport
  const source = canvas.nodes.find((n) => n.data.kind === 'generate')!
  const background = canvas.nodes.find((n) => n.data.role === '배경')!
  source.data.mode = 'all'
  const target = block('generate', 1214, 60, {
    title: '변형',
    guidance: { facePriority: false, naturalPhoto: false },
    text: `@[${source.id}] 와 @[${background.id}]`,
  })
  canvas.nodes.push(target)
  canvas.edges.push(wire(source, target.id), wire(background, target.id))
  expect((await p.request.put(url, { data: workspace })).ok()).toBe(true)
  const requests: string[] = []
  p.on('request', (request) => {
    if (request.method() === 'POST' && /\/api\/(plans|runs|job)$/.test(request.url())) {
      requests.push(request.url())
    }
  })
  await p.reload()
  await p.getByLabel('변형 상세 설정').click()
  const inspector = p.locator('.inspector')
  const refs = inspector.getByRole('list', { name: '참조 이미지' }).getByRole('button')
  const prompt = '@Image Generator (이미지 1) 와 @알프스 (이미지 2 · 배경)'
  await expect(inspector.locator('.compiled')).toHaveText(prompt)
  await expect(refs).toHaveText([/알파인 룩 01/, /알프스/])
  const request = inspector.getByRole('combobox', { name: '요청' })
  await expect(request.locator('option:checked')).toHaveText('1 / 2')
  await request.press('2')
  await expect(refs).toHaveText([/알파인 룩 02/, /알프스/])
  await expect(inspector.locator('.compiled')).toHaveText(prompt)
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await inspector.getByRole('button', { name: '프롬프트 복사' }).click()
  await expect.poll(() => p.evaluate(() => navigator.clipboard.readText())).toBe(prompt)
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await inspector.getByRole('combobox', { name: 'Request' }).press('1')
  await expect(inspector.getByRole('list', { name: 'Reference images' }).getByRole('button')).toHaveText([
    /알파인 룩 01/,
    /알프스/,
  ])
  expect(requests).toEqual([])
})

test('원본을 닫으면 이미지 라이브러리의 검색과 선택이 유지된다', async ({ ui: p }) => {
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await p.locator('.library-btn').click()
  const library = p.getByRole('dialog', { name: 'Image library' })
  const search = library.locator('.search input').first()
  await search.fill('알프스')
  await library.locator('.photo').first().click()
  await library.getByRole('button', { name: 'View original' }).click()
  const viewer = p.getByRole('dialog', { name: 'View original' })
  await expect(viewer.getByRole('img', { name: '알프스' })).toBeVisible()
  await p.keyboard.press('1')
  await expect(viewer.getByRole('button', { name: '100%' })).toHaveAttribute('aria-pressed', 'true')
  await viewer.getByRole('button', { name: 'Close' }).click()
  await expect(search).toHaveValue('알프스')
  await expect(library.locator('.assetbottom')).toContainText('알프스')
})

test('동명 캔버스를 예전 프로젝트명으로 찾고 이름 변경 후에도 구분한다', async ({ ui: p }) => {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const workspace: Workspace = await (await p.request.get(url)).json()
  const original = workspace.canvases[0]
  original.project = 'Studio Winter'
  workspace.canvases.push(
    { id: 'summer', project: 'Studio Summer', name: original.name, nodes: [], edges: [] },
    { id: 'copy', project: 'Archive', name: '여름 화보 복사본', nodes: [], edges: [] },
  )
  expect((await p.request.put(url, { data: workspace })).ok()).toBe(true)
  await p.reload()

  const title = p.locator('.crumb')
  await expect(title).toHaveText(original.name)
  await expect(title).not.toHaveAttribute('title', /Studio Winter/)
  await title.click()
  const dialog = p.getByRole('dialog', { name: '캔버스 관리' })
  await expect(dialog).not.toContainText(/프로젝트|Studio Winter|Studio Summer|Archive/)
  const matching = dialog.getByRole('button', { name: original.name, exact: true })
  await expect(matching).toHaveCount(2)
  const search = dialog.getByRole('searchbox')
  await search.fill('  studio summer  ')
  await matching.click()
  await expect(p.locator('.react-flow__node')).toHaveCount(0)
  await title.click()
  await dialog.getByRole('textbox').fill('  여름 화보  ')
  await dialog.getByRole('button', { name: '변경 저장' }).click()
  await expect(title).toHaveText('여름 화보')
  await saved(p)
  await p.reload()

  await title.click()
  await search.fill('Winter')
  await expect(matching).toBeVisible()
  await search.fill('Summer')
  await expect(dialog.getByRole('button', { name: '여름 화보', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '캔버스 복제' }).click()
  await expect(title).toHaveText('여름 화보 복사본 2')
  await title.click()
  await matching.click()
  await expect(p.locator('.nl-generate')).toBeVisible()
})

test('캔버스와 템플릿 검색은 작업을 바꾸지 않고 초기화할 수 있다', async ({ ui: p }) => {
  await p.locator('.toolbar [title="템플릿 저장"]').click()
  await p.getByPlaceholder('템플릿 이름').fill('다음 화보')
  await p.getByRole('button', { name: '저장', exact: true }).click()
  await p.locator('.brand').click()
  const dialog = p.getByRole('dialog', { name: '캔버스 관리' })
  const search = dialog.getByRole('searchbox')
  await search.fill('다음 화보')
  await expect(dialog.getByText(/다음 화보/)).toBeVisible()
  await expect(dialog.getByLabel('캔버스 복제')).toHaveCount(0)
  await search.fill('no such canvas')
  await expect(dialog.getByText('검색 결과가 없습니다.')).toBeVisible()
  await dialog.getByRole('button', { name: '검색 지우기' }).click()
  await expect(search).toBeFocused()
  await expect(dialog.getByLabel('캔버스 복제')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(p.locator('.react-flow__node')).toHaveCount(4)
  await expect(p.locator('.brand')).toBeFocused()
})

test('Result Studio의 원본 보기를 닫으면 선택과 키보드 탐색이 이어진다', async ({ ui: p }) => {
  await p.getByRole('button', { name: 'Result Studio', exact: true }).click()
  const studio = p.getByRole('dialog', { name: 'Result Studio' })
  const search = studio.getByLabel('결과 검색')
  await search.fill('알파인 룩')
  await studio.getByRole('button', { name: '다음 이미지' }).click()
  const photo = studio.getByRole('button', { name: '원본 보기', exact: true })
  await expect(photo).toBeVisible()
  const original = await photo.locator('img').getAttribute('src')
  await photo.click()
  const viewer = p.getByRole('dialog', { name: '원본 보기' })
  const image = viewer.getByRole('img')
  await expect(image).toHaveAttribute('src', original!)
  await expect(viewer.getByRole('button', { name: 'Result Studio' })).toHaveCount(0)
  await image.dblclick()
  await expect(viewer.getByRole('button', { name: '200%' })).toHaveAttribute('aria-pressed', 'true')
  await p.keyboard.press('ArrowLeft')
  await p.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(photo).toBeFocused()
  await expect(search).toHaveValue('알파인 룩')
  await expect(studio.getByText('2 / 2')).toBeVisible()
  await p.keyboard.press('ArrowLeft')
  await expect(studio.getByText('1 / 2')).toBeVisible()
})

test('라이브러리에서 Tab으로 이동한 뒤 닫으면 원래 도구로 돌아간다', async ({ ui: p }) => {
  const open = p.locator('.library-btn')
  await open.click()
  const library = p.getByRole('dialog', { name: '이미지 라이브러리' })
  await expect(library.getByRole('searchbox')).toBeFocused()
  await p.keyboard.press('Shift+Tab')
  await p.keyboard.press('Shift+Tab')
  await p.keyboard.press('Tab')
  await expect(library.locator(':focus')).toHaveCount(1)
  await p.keyboard.press('Escape')
  await expect(open).toBeFocused()
})
