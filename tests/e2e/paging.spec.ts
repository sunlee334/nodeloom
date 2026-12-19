import { expect } from '@playwright/test'
import { test } from './fixture'
import type { Asset } from '../../shared/model'

test.use({
  subscription: {
    catalog: async () => ({ models: [] }),
    generate: async () => {
      throw new Error('Unexpected generation request')
    },
  },
})

function asset(id: number): Asset {
  return {
    id: 'page-' + id,
    name: 'Image ' + id,
    created: 10000 - id,
    width: 2000,
    height: 2000,
    favorite: false,
    folder: '',
    tags: [],
    url: '/examples/ridge.webp',
    thumb: '/examples/ridge.webp',
  }
}

test('라이브러리는 보이는 행만 렌더링하고 다음 페이지에서 선택한 원본을 유지한다', async ({ ui: p }) => {
  const pages: number[] = []
  await p.route('**/api/library?*', (route) => {
    const params = new URL(route.request().url()).searchParams
    const start = Number(params.get('cursor') ?? 0)
    pages.push(start)
    return route.fulfill({
      json: {
        items: Array.from({ length: 80 }, (_, i) => asset(start + i)),
        total: 10000,
        next: String(start + 80),
      },
    })
  })
  await p.locator('.library-btn').click()
  const grid = p.locator('.assets')
  await expect(grid).toHaveAttribute('data-total', '10000')
  await expect(grid.locator('.photo img').first()).toHaveAttribute('src', /\?size=small$/)
  expect(await grid.locator('.photo').count()).toBeLessThan(40)
  expect(pages).toEqual([0])
  await grid.evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  await expect.poll(() => pages).toEqual([0, 80])
  await grid.getByText('Image 80', { exact: true }).click()
  await expect(p.locator('.assetbottom')).toContainText('Image 80')
  await grid.evaluate((node) => {
    node.scrollTop = 0
  })
  await expect(grid.getByText('Image 80', { exact: true })).toHaveCount(0)
  await p.getByRole('button', { name: '원본 보기', exact: true }).click()
  await expect(p.locator('.lightbox img')).toHaveAttribute('src', '/examples/ridge.webp')
  expect(pages).toEqual([0, 80])
})

test('검색어를 바꿔도 늦은 응답이 덮어쓰지 않고 실패한 필터는 재시도한다', async ({ ui: p }) => {
  let resume!: () => void
  const pending = new Promise<void>((resolve) => {
    resume = resolve
  })
  let fail = true
  await p.route('**/api/library?*', async (route) => {
    const params = new URL(route.request().url()).searchParams
    if (params.get('search') === 'old') await pending
    if (params.get('filter') === 'favorites' && fail) {
      fail = false
      return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
    }
    const id = params.get('search') === 'new' ? 2 : 1
    return route.fulfill({ json: { items: [asset(id)], total: 1 } })
  })
  await p.locator('.library-btn').click()
  const search = p.locator('.search input')
  const first = p.waitForRequest('**/api/library?search=old*')
  await search.fill('old')
  await first
  const cancelled = p.waitForEvent('requestfailed', (r) => r.url().includes('search=old'))
  await search.fill('new')
  await cancelled
  resume()
  await expect(p.locator('.assets .photo span')).toHaveText('Image 2')
  await p.locator('.tabs').getByText('즐겨찾기', { exact: true }).click()
  await p.getByRole('alert').getByRole('button').click()
  await expect(p.locator('.assets .photo span')).toHaveText('Image 2')
})

test('즐겨찾기에서 제외해도 선택한 이미지와 저장한 태그를 유지한다', async ({ ui: p }) => {
  let item = { ...asset(5), favorite: true }
  await p.route('**/api/library?*', (route) => route.fulfill({ json: { items: [item], total: 1 } }))
  await p.route('**/api/assets/page-5', (route) => {
    item = { ...item, ...route.request().postDataJSON() }
    return route.fulfill({ json: item })
  })
  await p.locator('.library-btn').click()
  await p.locator('.tabs').getByText('즐겨찾기', { exact: true }).click()
  await p.locator('.assets .photo').click()
  await p.getByPlaceholder('태그, 쉼표로 구분').fill('test, saved')
  await p.locator('.assetbottom').getByRole('button', { name: '저장' }).click()
  await expect(p.getByText('분류 저장 완료')).toBeVisible()
  await p.locator('.assets .heart').click()
  await expect(p.locator('.assets')).toHaveAttribute('data-total', '0')
  await expect(p.locator('.assets .photo')).toHaveCount(0)
  await expect(p.locator('.assetbottom')).toContainText('Image 5')
  expect(item).toMatchObject({ favorite: false, tags: ['test', 'saved'] })
})
