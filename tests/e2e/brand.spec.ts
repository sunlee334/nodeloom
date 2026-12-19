import { expect, type Page } from '@playwright/test'
import { saved, test } from './fixture'

async function director(p: Page) {
  await p.locator('.brand').click()
  await p.getByRole('dialog').getByRole('button', { name: '광고 디렉터' }).click()
}

test('브랜드 스타일은 다른 캔버스에서 불러오고 삭제 후에도 제작한 장면에 남는다', async ({ ui: p }) => {
  await director(p)
  await p.getByText('브랜드 프리셋', { exact: true }).click()
  await p.getByLabel('브랜드 이름').fill('루나')
  await p.getByLabel('브랜드 스타일').fill('남색 간접 조명 @[night]')
  await p.getByRole('button', { name: '브랜드 저장' }).click()
  await expect(p.getByLabel('저장한 브랜드')).toHaveValue(/.+/)
  await p.getByRole('group', { name: '인물 사진' }).getByRole('button', { name: '모델' }).click()
  await p.getByRole('group', { name: '제품 사진' }).getByRole('button', { name: '알프스' }).click()
  await p.getByRole('button', { name: '장면 2개 추가' }).click()
  await saved(p)
  await p.locator('.brand').click()
  await p.getByText('새 Canvas', { exact: true }).click()
  await p.getByPlaceholder('새 Canvas 이름').fill('두 번째')
  await p.getByText('만들기', { exact: true }).click()
  await saved(p)
  await p.reload()
  await saved(p)
  await director(p)
  await p.getByText('브랜드 프리셋', { exact: true }).click()
  await p.getByLabel('저장한 브랜드').selectOption({ label: '루나' })
  await expect(p.getByLabel('브랜드 스타일')).toHaveValue('남색 간접 조명 @[night]')
  await p.getByLabel('브랜드 스타일').fill('노란색')
  await p.getByRole('button', { name: '브랜드 업데이트' }).click()
  await saved(p)
  const workspace = async () => (await p.request.get(new URL('/api/workspace', p.url()).href)).json()
  expect((await workspace()).brands[0].style).toBe('노란색')
  p.once('dialog', (d) => d.accept())
  await p.getByRole('button', { name: '브랜드 삭제' }).click()
  await saved(p)
  const w = await workspace()
  expect(w.brands).toHaveLength(0)
  expect(JSON.stringify(w.canvases)).toContain('남색 간접 조명 @[night]')
  expect(JSON.stringify(w.canvases)).not.toContain('노란색')
})

test.describe('AI 촬영안', () => {
  const calls: string[] = []
  const suggestions = {
    lifestyle: '식탁에 놓인 파란 병',
    studio: '푸른 스튜디오',
    selfie: '하늘',
    use: '개봉',
    banner: '여백',
  }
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
      generate: async (request) => {
        calls.push(request.prompt)
        return { images: [], text: JSON.stringify(suggestions) }
      },
    },
  })
  test('촬영 제안을 승인하고 검토한 뒤 적용하고 제품을 바꾸면 수동 편집만 남긴다', async ({ ui: p }) => {
    await director(p)
    const product = p.getByRole('group', { name: '제품 사진' })
    await product.getByRole('button', { name: '알프스' }).click()
    await p.getByLabel('광고 목적').fill('신제품 출시')
    await p.getByLabel('제품 설명').fill('파란 유리병')
    const first = p.getByLabel('일상 사진 장면 지시')
    const second = p.getByLabel('스튜디오 화보 장면 지시')
    await second.fill('직접 편집한 장면')
    await p.getByRole('button', { name: 'AI 촬영안 노드 추가' }).click()
    await p.locator('.nl-analyze').getByRole('button', { name: '이미지 분석' }).click()
    const modal = p.getByRole('dialog')
    await expect(modal).toContainText('ChatGPT 구독')
    expect(calls).toHaveLength(0)
    await modal.getByRole('button', { name: '실행', exact: true }).click()
    await expect(p.locator('.nl-analyze .nl-result')).toContainText(suggestions.lifestyle)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('신제품 출시')
    await director(p)
    await expect(first).not.toHaveValue(suggestions.lifestyle)
    await expect(p.getByText('분석 결과 검토')).toHaveCount(0)
    await p.getByText('AI 촬영안 검토', { exact: true }).click()
    await p.getByRole('button', { name: '촬영안 적용' }).click()
    await expect(first).toHaveValue(suggestions.lifestyle)
    await expect(second).toHaveValue('직접 편집한 장면')
    await p.getByLabel('제품 분류').selectOption('1')
    await expect(first).not.toHaveValue(suggestions.lifestyle)
    await expect(p.getByText('AI 촬영안 검토', { exact: true })).toHaveCount(0)
    await p.getByLabel('제품 분류').selectOption('0')
    await expect(first).toHaveValue(suggestions.lifestyle)
    await product.getByRole('button', { name: '모델' }).click()
    await expect(first).not.toHaveValue(suggestions.lifestyle)
    await expect(second).toHaveValue('직접 편집한 장면')
    expect(calls).toHaveLength(1)
  })
})
