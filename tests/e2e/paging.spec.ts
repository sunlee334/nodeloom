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
  const tags = p.getByPlaceholder('태그, 쉼표로 구분')
  await tags.fill('첫 페이지')
  await grid.evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  await expect.poll(() => pages).toEqual([0, 80])
  await grid.getByText('Image 80', { exact: true }).click()
  await expect(p.locator('.assetbottom')).toContainText('Image 80')
  await expect(tags).toHaveValue('')
  await grid.evaluate((node) => {
    node.scrollTop = 0
  })
  await expect(grid.getByText('Image 80', { exact: true })).toHaveCount(0)
  await p.getByRole('button', { name: '원본 보기', exact: true }).click()
  await expect(p.locator('.lightbox img')).toHaveAttribute('src', '/examples/ridge.webp')
  await p.keyboard.press('Escape')
  await grid.getByText('Image 0', { exact: true }).click()
  await expect(tags).toHaveValue('첫 페이지')
  expect(pages).toEqual([0, 80])
})

test('긴 폴더와 태그를 검색할 때 한글 분리나 대소문자 변환으로 길이 제한에 걸리지 않는다', async ({
  ui: p,
}) => {
  const folder = '각'.repeat(256)
  const tag = '박'.repeat(86)
  const query = folder + ' ' + tag
  const expanding = Array.from({ length: 5 }, (_, i) => 'İ'.repeat(110) + i)
  const assets: Asset[] = await (await p.request.get(new URL('/api/assets', p.url()).href)).json()
  const photo = assets[0]
  const edited = await p.request.patch(new URL('/api/assets/' + photo.id, p.url()).href, {
    data: { folder, tags: [tag, ...expanding] },
  })
  await expect(edited).toBeOK()
  await p.locator('.library-btn').click()
  const search = p.getByLabel('라이브러리 검색')
  const results = p.locator('.assets .photo')
  for (const word of [query, query.normalize('NFD'), expanding.join(' ')]) {
    await search.fill('')
    await expect(results).toHaveCount(4)
    const response = p.waitForResponse('**/api/library?*')
    await search.fill(word)
    expect((await response).status()).toBe(200)
    await expect(results).toHaveText([photo.name])
    await expect(search).toHaveValue(word)
  }
})

test('이미지 목록이 누락된 응답을 받으면 오류를 표시하고 다시 요청한다', async ({ ui: p }) => {
  await p.route('**/api/library?*', (route) => route.fulfill({ json: { total: 4 } }), { times: 1 })
  await p.locator('.library-btn').click()
  const alert = p.getByRole('alert')
  await expect(alert).toContainText('이미지를 불러올 수 없습니다.')
  await alert.getByRole('button', { name: '다시 시도' }).click()
  await expect(p.locator('.assets .photo')).toHaveCount(4)
  await expect(alert).toHaveCount(0)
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

test('검색과 필터를 바꿔도 저장 전 폴더와 태그를 이미지별로 유지한다', async ({ ui: p }) => {
  const edits: unknown[] = []
  p.on('request', (request) => {
    if (request.method() === 'PATCH') edits.push(request.postDataJSON())
  })
  await p.locator('.library-btn').click()
  const alps = p.getByRole('button', { name: '알프스', exact: true })
  const model = p.getByRole('button', { name: '모델', exact: true })
  const folder = p.getByPlaceholder('폴더 이름')
  const tags = p.getByPlaceholder('태그, 쉼표로 구분')
  await alps.click()
  await folder.fill('배경')
  await tags.fill('눈, 산, ')
  await p.getByLabel('라이브러리 검색').fill('알프스')
  await expect(p.locator('.assets .photo')).toHaveCount(1)
  await expect(tags).toHaveValue('눈, 산, ')
  await p.getByRole('button', { name: '즐겨찾기', exact: true }).click()
  await expect(p.getByText('검색 결과 0장')).toBeVisible()
  await expect(p.getByRole('button', { name: '캔버스에 추가' })).toHaveCount(0)
  await p.getByRole('button', { name: '초기화' }).click()
  await model.click()
  await expect(folder).toHaveValue('')
  await expect(tags).toHaveValue('')
  await tags.fill('인물')
  await alps.click()
  await expect(folder).toHaveValue('배경')
  await expect(tags).toHaveValue('눈, 산, ')
  expect(edits).toEqual([])
  await p.locator('.assetbottom').getByRole('button', { name: '저장' }).click()
  await expect(p.getByText('분류 저장 완료')).toBeVisible()
  expect(edits).toEqual([{ folder: '배경', tags: ['눈', '산'] }])
  await model.click()
  await expect(tags).toHaveValue('인물')
  await p.keyboard.press('Escape')
  await p.locator('.library-btn').click()
  await model.click()
  await expect(tags).toHaveValue('')
  await alps.click()
  await expect(tags).toHaveValue('눈, 산')
})

test('저장하는 이미지의 중복 저장과 즐겨찾기만 막고 수정 중인 입력을 유지한다', async ({ ui: p }) => {
  const tags = p.getByPlaceholder('태그, 쉼표로 구분')
  const save = p.locator('.assetbottom').getByRole('button', { name: '저장' })
  const alps = p.getByRole('button', { name: '알프스', exact: true })
  const favorite = p.getByRole('button', { name: '알프스 즐겨찾기' })
  const model = p.getByRole('button', { name: '모델', exact: true })
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const writes: string[] = []
  await p.route('**/api/assets/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const first = writes.push(route.request().postDataJSON().tags[0]) === 1
    const response = await route.fetch()
    if (first) await pending
    await route.fulfill({ response })
  })
  await p.locator('.library-btn').click()
  await alps.click()
  await tags.fill('저장')
  await save.click()
  await expect(save).toBeDisabled()
  await expect(favorite).toBeDisabled()
  await tags.fill('수정 중')
  await p.locator('.assetbottom form').dispatchEvent('submit')
  await model.click()
  await tags.fill('인물')
  await save.click()
  await expect(p.getByText('분류 저장 완료')).toBeVisible()
  await alps.click()
  await expect(save).toBeDisabled()
  release()
  await expect(save).toBeEnabled()
  await expect(favorite).toBeEnabled()
  await expect(tags).toHaveValue('수정 중')
  await save.click()
  await expect.poll(() => writes).toEqual(['저장', '인물', '수정 중'])
  await expect(save).toBeEnabled()
  await model.click()
  await alps.click()
  await expect(tags).toHaveValue('수정 중')
})

for (const late of ['PATCH', 'GET']) {
  test('저장 중 검색해도 현재 결과에 저장된 태그를 표시한다 · 늦은 ' + late, async ({ ui: p }) => {
    await p.locator('.library-btn').click()
    await p.getByRole('button', { name: '알프스', exact: true }).click()
    const tags = p.getByPlaceholder('태그, 쉼표로 구분')
    const saved = p.getByText('분류 저장 완료')
    let send!: () => void
    const pending = new Promise<void>((resolve) => {
      send = resolve
    })
    await p.route('**/api/assets/*', async (route) => {
      if (route.request().method() === 'PATCH') await pending
      await route.continue()
    })
    if (late === 'GET') {
      await p.route(
        '**/api/library?*',
        async (route) => {
          const response = await route.fetch()
          send()
          await expect(saved).toBeVisible()
          await route.fulfill({ response })
        },
        { times: 1 },
      )
    }
    await tags.fill('새로운 태그')
    await p.locator('.assetbottom').getByRole('button', { name: '저장' }).click()
    await p.getByLabel('라이브러리 검색').fill('알프스')
    if (late === 'PATCH') {
      await expect(p.locator('.assets .photo')).toHaveCount(1)
      await expect(tags).toHaveValue('새로운 태그')
      send()
    }
    await expect(saved).toBeVisible()
    await expect(p.locator('.assets .photo')).toHaveCount(1)
    await expect(tags).toHaveValue('새로운 태그')
  })
}

test('저장 도중 바꾼 검색어와 더 이상 맞지 않는 태그는 추가할 수 없다', async ({ ui: p }) => {
  const image = { ...asset(1), tags: ['이전 태그'] }
  await p.route('**/api/library?*', (route) => route.fulfill({ json: { items: [image], total: 1 } }))
  await p.route('**/api/assets/page-1', async (route) => {
    await p.getByLabel('라이브러리 검색').fill('이전 태그')
    await expect(p.getByText('검색 결과 1장')).toBeVisible()
    await route.fulfill({ json: { ...image, ...route.request().postDataJSON() } })
  })
  await p.locator('.library-btn').click()
  await p.getByPlaceholder('태그, 쉼표로 구분').fill('새로운 태그')
  await p.locator('.assetbottom').getByRole('button', { name: '저장' }).click()
  await expect(p.getByText('분류 저장 완료')).toBeVisible()
  await expect(p.getByText('검색 결과 0장')).toBeVisible()
  await expect(p.locator('.assets .photo')).toHaveCount(0)
  await expect(p.getByRole('button', { name: '캔버스에 추가' })).toHaveCount(0)
})

test('저장 도중 새 태그로 검색하면 저장 완료 후 이미지가 나타난다', async ({ ui: p }) => {
  await p.route('**/api/assets/*', async (route) => {
    if (route.request().method() === 'PATCH') {
      await p.getByLabel('라이브러리 검색').fill('새로운 태그')
      await expect(p.getByText('검색 결과 0장')).toBeVisible()
    }
    await route.continue()
  })
  await p.locator('.library-btn').click()
  await p.getByRole('button', { name: '알프스', exact: true }).click()
  await p.getByPlaceholder('태그, 쉼표로 구분').fill('새로운 태그')
  await p.locator('.assetbottom').getByRole('button', { name: '저장' }).click()
  await expect(p.getByText('분류 저장 완료')).toBeVisible()
  await expect(p.getByText('검색 결과 1장')).toBeVisible()
  await expect(p.locator('.assets .photo')).toHaveText('알프스')
})
