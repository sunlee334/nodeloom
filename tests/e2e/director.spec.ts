import { expect, type Page } from '@playwright/test'
import { saved, test } from './fixture'
import type { Workspace } from '../../shared/model'

async function director(p: Page) {
  await p.locator('.brand').click()
  await p
    .getByRole('dialog', { name: '프로젝트와 Canvas' })
    .getByRole('button', { name: '광고 디렉터' })
    .click()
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
  await p.getByText('새 Canvas', { exact: true }).click()
  await p.getByPlaceholder('새 Canvas 이름').fill('여름 광고')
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
