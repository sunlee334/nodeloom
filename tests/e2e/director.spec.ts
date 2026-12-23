import { expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { saved, test, workspaceDraft } from './fixture'
import type { Workspace } from '../../shared/model'

async function director(p: Page) {
  await p.locator('.brand').click()
  await p.getByRole('dialog', { name: '캔버스 관리' }).getByRole('button', { name: '광고 디렉터' }).click()
  return p.getByRole('dialog', { name: '광고 디렉터' })
}

async function snapshot(p: Page) {
  await saved(p)
  const response = await p.request.get(new URL('/api/workspace', p.url()).href)
  return (await response.json()) as Workspace
}

test('광고 디렉터에서 사진 두 장과 선택한 장면을 삽입하고 제품만 교체한 뒤 프로필을 다시 쓴다', async ({
  ui: p,
}) => {
  const posts: string[] = []
  p.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/(plans|runs|job)$/.test(r.url())) posts.push(r.url())
  })
  const d = await director(p)
  const portraits = d.getByRole('group', { name: '인물 사진' }).getByRole('button')
  const products = d.getByRole('group', { name: '제품 사진' }).getByRole('button')
  await expect(d.getByRole('button', { name: '장면 2개 추가' })).toBeDisabled()
  await portraits.nth(0).click()
  await portraits.nth(2).click()
  await d.getByLabel('프로필 이름').fill('하늘')
  await d.getByLabel('인물 외형').fill('단발 @[hair]')
  await d.getByRole('button', { name: '프로필 저장' }).click()
  await expect(products.nth(0)).toBeDisabled()
  await products.nth(1).click()
  await d.getByLabel('제품 분류').selectOption({ label: '뷰티' })
  await d.getByLabel('제품 설명').fill('파란 유리병')
  await d.getByLabel('광고 목적').fill('봄 출시')
  await d.getByLabel('대상 고객').fill('여행객')
  await d.getByRole('checkbox', { name: '셀카' }).check()
  await d.getByLabel('셀카 장면 지시').fill('거울 앞 셀카')
  await d.getByRole('button', { name: '장면 3개 추가' }).click()
  const ads = p.locator('.nl-generate')
  await expect(ads).toHaveCount(4)
  await ads.last().getByTitle('상세 설정', { exact: true }).click()
  const prompt = p.locator('.inspector .compiled')
  for (const phrase of [
    '하늘 1',
    '하늘 2',
    '단발 @[hair]',
    '파란 유리병',
    '용기 정면',
    '봄 출시',
    '여행객',
    '거울 앞 셀카',
  ]) {
    await expect(prompt).toContainText(phrase)
  }
  const editor = p.locator('.nl-product')
  await editor.locator('summary').click()
  const description = editor.getByLabel('광고 제품 설명')
  await expect(description).toHaveValue(/파란 유리병/)
  await description.fill('수정한 병 @[label]')
  await expect(prompt).toContainText('수정한 병 @[label]')
  await expect(prompt).not.toContainText('파란 유리병')
  await p.getByLabel('이미지 업로드', { exact: true }).last().setInputFiles('public/examples/ridge.webp')
  await expect(prompt).toContainText('@ridge')
  await expect(prompt).not.toContainText('수정한 병')
  await expect(prompt).not.toContainText('용기 정면')
  await editor.locator('summary').click()
  await expect(description).toHaveValue('')
  const workspace = await snapshot(p)
  expect(workspace.profiles?.[0].assetIds).toHaveLength(2)
  expect(workspace.canvases[0].nodes.every((n) => !n.data.product)).toBeTruthy()
  await p.reload()
  await p.locator('.brand').click()
  await p.getByText('새 캔버스', { exact: true }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('여름 광고')
  await p.getByText('만들기', { exact: true }).click()
  await saved(p)
  await p.reload()
  await p.setViewportSize({ width: 390, height: 740 })
  await p.getByRole('button', { name: '광고 디렉터' }).click()
  await d.getByRole('combobox', { name: '저장한 프로필' }).selectOption({ label: '하늘' })
  await expect(d.getByLabel('인물 외형')).toHaveValue('단발 @[hair]')
  await expect(d.locator('[aria-pressed="true"] img')).toHaveCount(2)
  await expect
    .poll(() =>
      d.locator('img').evaluateAll((els) => els.every((el) => (el as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true)
  expect(await d.locator('.dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await d.getByLabel('인물 외형').fill('짧은 머리')
  await d.getByRole('button', { name: '프로필 업데이트' }).click()
  await d.getByRole('button', { name: '인물 생성기 추가' }).click()
  await expect(p.locator('.nl-generate')).toHaveCount(1)
  const next = await snapshot(p)
  expect(next.profiles?.[0].appearance).toBe('짧은 머리')
  expect(
    next.canvases
      .find((c) => c.id === workspace.active)
      ?.nodes.some((n) => n.data.text?.includes('단발 @[hair]')),
  ).toBeTruthy()
  expect(next.canvases.find((c) => c.id === next.active)?.nodes[0].data.text).toContain(
    '성인 가상 인플루언서',
  )
  await director(p)
  const remove = d.getByRole('button', { name: '프로필 삭제' })
  p.once('dialog', (dialog) => dialog.dismiss())
  await remove.click()
  await expect(remove).toBeVisible()
  p.once('dialog', (dialog) => dialog.accept())
  await remove.click()
  await expect(remove).toHaveCount(0)
  const after = await snapshot(p)
  expect(after.profiles).toEqual([])
  expect(after.templates).toEqual(next.templates)
  expect(after.canvases.find((c) => c.id === workspace.active)).toEqual(
    next.canvases.find((c) => c.id === workspace.active),
  )
  expect(posts).toEqual([])
})

test.describe('제품 분석', () => {
  let calls = 0
  test.use({
    subscription: {
      catalog: async () => ({
        models: [
          {
            id: 'test',
            label: 'Test',
            efforts: ['low'],
            defaultEffort: 'low',
            isDefault: true,
            vision: true,
          },
        ],
      }),
      generate: async () => {
        calls++
        return { images: [], text: '갈색 병과 흰색 뚜껑' }
      },
    },
  })
  test('승인 뒤 분석 결과를 직접 반영하고 사진이 바뀌면 설명을 지운다', async ({ ui: p }) => {
    const d = await director(p)
    await d.getByLabel('광고 목적').fill('겨울 캠페인')
    const products = d.getByRole('group', { name: '제품 사진' }).getByRole('button')
    await products.nth(1).click()
    await d.getByLabel('제품 설명').fill('직접 입력')
    await d.getByRole('button', { name: '분석 노드 추가' }).click()
    await p.locator('.nl-analyze').getByRole('button', { name: '이미지 분석', exact: true }).click()
    const approve = p.getByRole('dialog').getByRole('button', { name: '실행', exact: true })
    await expect(approve).toBeVisible()
    expect(calls).toBe(0)
    await approve.click()
    await expect(p.locator('.nl-analyze .nl-result')).toHaveText('갈색 병과 흰색 뚜껑')
    expect(calls).toBe(1)
    await director(p)
    await expect(d.getByLabel('광고 목적')).toHaveValue('겨울 캠페인')
    await d.getByText('분석 결과 검토').click()
    await expect(d.getByLabel('제품 설명')).toHaveValue('직접 입력')
    await d.getByRole('button', { name: '제품 설명을 분석 결과로 교체' }).click()
    await expect(d.getByLabel('제품 설명')).toHaveValue('갈색 병과 흰색 뚜껑')
    await products.nth(0).click()
    await expect(d.getByLabel('제품 설명')).toHaveValue('')
    await expect(d.getByText('분석 결과 검토')).toHaveCount(0)
    await p.keyboard.press('Escape')
    await p.getByLabel('이미지 업로드', { exact: true }).last().setInputFiles('public/examples/ridge.webp')
    await expect(p.locator('.nl-image').last()).toContainText('ridge')
    await director(p)
    await d.getByRole('group', { name: '제품 사진' }).getByRole('button', { name: 'ridge' }).click()
    await expect(d.getByLabel('제품 설명')).toHaveValue('')
    await expect(d.getByText('분석 결과 검토')).toHaveCount(0)
    expect(calls).toBe(1)
  })
})

async function draft(p: Page) {
  await saved(p)
  const d = await director(p)
  await d.getByRole('group', { name: '인물 사진' }).getByRole('button', { name: '모델' }).click()
  await d.getByLabel('프로필 이름').fill('하늘')
  await d.getByLabel('인물 외형').fill('단발')
  return d
}

test('프로필 저장 응답을 기다리고 수정한 초안에는 이전 저장 완료를 표시하지 않는다', async ({ ui: p }) => {
  const d = await draft(p)
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  await p.route('**/api/workspace', async (route) => {
    if (route.request().method() === 'PUT') await promise
    await route.continue()
  })
  const started = p.waitForRequest((r) => r.url().endsWith('/api/workspace') && r.method() === 'PUT')
  await d.getByRole('button', { name: '프로필 저장' }).click()
  await started
  try {
    expect(await d.getByRole('button', { name: '저장한 프로필' }).count()).toBe(0)
    await expect(d.getByRole('button', { name: '저장 중' })).toBeDisabled()
    await d.getByLabel('인물 외형').fill('긴 머리')
  } finally {
    resolve()
  }
  expect((await snapshot(p)).profiles).toMatchObject([{ appearance: '단발' }])
  await expect(d.getByRole('button', { name: '프로필 업데이트' })).toBeEnabled()
  await d.getByRole('button', { name: '프로필 업데이트' }).click()
  await expect(d.getByRole('button', { name: '저장한 프로필' })).toBeDisabled()
  expect((await snapshot(p)).profiles).toMatchObject([{ appearance: '긴 머리' }])
})

test('프로필 저장 충돌을 창 안에서 알리고 초안과 다른 창의 문서를 유지한다', async ({ ui: p }) => {
  const d = await draft(p)
  const other = await workspaceDraft(p)
  other.workspace.canvases[0].name = '다른 창'
  await other.save()
  await d.getByRole('button', { name: '프로필 저장' }).click()
  await expect(p.locator('.saved')).toHaveText('저장 충돌')
  expect(await d.getByRole('button', { name: '저장한 프로필' }).count()).toBe(0)
  await expect(d.getByRole('alert')).toContainText('다른 창')
  await expect(d.getByLabel('프로필 이름')).toHaveValue('하늘')
  await expect(d.getByLabel('인물 외형')).toHaveValue('단발')
  await expect(d.getByRole('button', { name: '프로필 업데이트' })).toBeDisabled()
  const w = await (await p.request.get(new URL('/api/workspace', p.url()).href)).json()
  expect(w.canvases[0].name).toBe('다른 창')
  expect(w.profiles ?? []).toHaveLength(0)
})

test('일시적인 저장 실패 후 수정하고 재시도해도 같은 프로필 하나만 저장한다', async ({ ui: p }) => {
  const d = await draft(p)
  await p.route(
    '**/api/workspace',
    (route) => route.fulfill({ status: 503, json: { error: '잠시 후 다시 시도하세요.' } }),
    { times: 1 },
  )
  const first = p.waitForRequest((r) => r.url().endsWith('/api/workspace') && r.method() === 'PUT')
  await d.getByRole('button', { name: '프로필 저장' }).click()
  const { id } = (await first).postDataJSON().profiles[0]
  await expect(p.locator('.saved')).toContainText('저장 실패')
  expect(await d.getByRole('button', { name: '저장한 프로필' }).count()).toBe(0)
  await expect(d.getByRole('alert')).toContainText('잠시 후')
  await expect(d.getByLabel('인물 외형')).toHaveValue('단발')
  await d.getByLabel('프로필 이름').fill('하늘 수정')
  await d.getByRole('button', { name: '저장 다시 시도' }).click()
  await expect(d.getByRole('button', { name: '저장한 프로필' })).toBeDisabled()
  await expect(d.getByRole('alert')).toHaveCount(0)
  expect((await snapshot(p)).profiles).toMatchObject([{ id, name: '하늘 수정', appearance: '단발' }])
})

async function upload(p: Page, filename: string) {
  await p.locator('.library-btn').click()
  await p.locator('.upload input').setInputFiles(filename)
  await expect(p.locator('.nl-image')).toHaveCount(3)
  await saved(p)
}

test('예시와 같은 원본은 중복 선택할 수 없고 이전 프로필의 중복은 제거할 수 있다', async ({ ui: p }) => {
  await upload(p, 'public/examples/model.webp')
  const { workspace, save } = await workspaceDraft(p)
  const images = workspace.canvases[0].nodes.filter((n) => n.data.kind === 'image')
  const ids = [images[0].data.assetId!, images[2].data.assetId!]
  workspace.profiles = [{ id: 'legacy', name: '이전 인물', appearance: '단발', assetIds: ids }]
  await save()
  await p.reload()
  const d = await director(p)
  const portraits = d.getByRole('group', { name: '인물 사진' })
  const model = portraits.getByRole('button', { name: 'model', exact: true })
  await portraits.getByRole('button', { name: '모델' }).click()
  await expect(model).toBeDisabled()
  await d.getByLabel('저장한 프로필').selectOption('legacy')
  await d.getByRole('group', { name: '제품 사진' }).getByRole('button', { name: '알프스' }).click()
  await d.getByLabel('프로필 이름').fill('수정 인물')
  await expect(d).toContainText('서로 다른 사진')
  await expect(d.getByRole('button', { name: '프로필 업데이트' })).toBeDisabled()
  const add = d.getByRole('button', { name: '장면 2개 추가' })
  await expect(add).toBeDisabled()
  await model.click()
  await d.getByRole('button', { name: '프로필 업데이트' }).click()
  await expect(add).toBeEnabled()
  expect((await snapshot(p)).profiles).toMatchObject([{ id: 'legacy', assetIds: [ids[0]] }])
})

test('사진 확인 실패 후 선택을 유지하고 다시 확인한 뒤 저장한다', async ({ ui: p }) => {
  await p.route(
    '**/api/assets/character',
    (route) => route.fulfill({ status: 503, json: { error: '원본 확인 실패' } }),
    { times: 1 },
  )
  const d = await draft(p)
  const save = d.getByRole('button', { name: '프로필 저장' })
  await expect(save).toBeDisabled()
  await expect(d).toContainText('원본 확인 실패')
  await p.keyboard.press('Escape')
  await director(p)
  await expect(d).toContainText('원본 확인 실패')
  await d.getByRole('button', { name: '사진 다시 확인' }).click()
  await save.click()
  expect((await snapshot(p)).profiles?.[0].assetIds).toHaveLength(1)
})

test.describe('생성한 원본 확인', () => {
  test.use({
    subscription: {
      catalog: async () => ({
        models: [
          {
            id: 'test',
            label: 'Test',
            efforts: ['low'],
            defaultEffort: 'low',
            isDefault: true,
            vision: true,
          },
        ],
      }),
      generate: async (request) => ({
        images: Array(request.count).fill(await readFile('public/examples/ridge.webp', 'base64')),
      }),
    },
  })
  test('생성 결과와 재업로드한 원본은 인물 간에도 제품과도 중복 적용하지 않는다', async ({ ui: p }) => {
    await p.locator('.nl-generate').getByRole('button', { name: '이미지 생성', exact: true }).click()
    await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
    await expect(p.locator('.nl-generate .nl-preview img')).toBeVisible()
    await upload(p, 'public/examples/ridge.webp')
    const d = await director(p)
    const portraits = d.getByRole('group', { name: '인물 사진' })
    const products = d.getByRole('group', { name: '제품 사진' })
    const add = d.getByRole('button', { name: '장면 2개 추가' })
    const save = d.getByRole('button', { name: '프로필 저장' })
    await d.getByLabel('프로필 이름').fill('새 인물')
    await portraits.getByRole('button', { name: '시안 1' }).click()
    const same = portraits.getByRole('button', { name: 'ridge' })
    await same.click()
    await products.getByRole('button', { name: '알프스' }).click()
    await expect(d).toContainText('서로 다른 사진')
    await expect(save).toBeDisabled()
    await expect(add).toBeDisabled()
    await same.click()
    await expect(add).toBeEnabled()
    await products.getByRole('button', { name: 'ridge' }).click()
    await expect(d).toContainText('서로 다른 원본')
    await expect(add).toBeDisabled()
    await save.click()
    expect((await snapshot(p)).profiles?.[0].assetIds).toHaveLength(1)
    await products.getByRole('button', { name: '알프스' }).click()
    await expect(add).toBeEnabled()
  })
})
