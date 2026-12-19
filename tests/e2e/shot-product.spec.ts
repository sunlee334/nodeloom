import { expect } from '@playwright/test'
import { saved, test } from './fixture'

const calls: string[] = []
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
    generate: async ({ prompt }) => {
      calls.push(prompt)
      return {
        images: [],
        text: JSON.stringify({
          lifestyle: '이전 제품인 파란 병을 든 모습',
          studio: '화보',
          selfie: '셀카',
          use: '사용',
          banner: '배너',
        }),
      }
    },
  },
})

test('직접 제품 교체 후 AI 촬영안의 이전 제품 지시를 자동으로 전송하지 않는다', async ({ ui: p }) => {
  const open = async () => {
    await p.locator('.brand').click()
    await p.getByRole('dialog').getByRole('button', { name: '광고 디렉터' }).click()
  }
  await open()
  await p.getByRole('group', { name: '인물 사진' }).getByRole('button', { name: '모델' }).click()
  await p.getByRole('group', { name: '제품 사진' }).getByRole('button', { name: '알프스' }).click()
  await p.getByLabel('제품 설명', { exact: true }).fill('파란 병 50mL')
  await p.getByRole('button', { name: 'AI 촬영안 노드 추가' }).click()
  const planner = p.locator('.nl-analyze')
  await planner.getByRole('button', { name: '이미지 분석', exact: true }).click()
  await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
  await expect(planner.locator('.nl-result')).toContainText('파란 병')
  await open()
  await p.getByText('AI 촬영안 검토', { exact: true }).click()
  await p.getByRole('button', { name: '촬영안 적용' }).click()
  await p.getByLabel('스튜디오 화보 장면 지시').fill('직접 작성한 장면')
  await p.getByRole('button', { name: '장면 2개 추가' }).click()
  const uploads = p.getByLabel('이미지 업로드', { exact: true })
  await expect(uploads).toHaveCount(5)
  await uploads.nth(2).setInputFiles('public/examples/ridge.webp')
  await expect(planner).toContainText('AI 촬영안 노드를 다시 추가하세요')
  await uploads.last().setInputFiles('public/examples/ridge.webp')
  const suggestion = p.locator('.nl-generate').nth(1)
  const apply = suggestion.getByRole('button', { name: '이 장면 지시를 새 제품에 적용' })
  await expect(apply).toBeVisible()
  await expect(p.locator('.nl-generate').last()).not.toContainText('제품이 바뀌었습니다')
  await saved(p)
  await p.reload()
  await expect(apply).toBeVisible()
  await suggestion.getByTitle('상세 설정', { exact: true }).click()
  const request = p.locator('.inspector .compiled')
  await expect(request).not.toContainText('파란 병')
  await apply.click()
  await expect(apply).toHaveCount(0)
  await expect(request).toContainText('파란 병을 든 모습')
  await expect(request).not.toContainText('50mL')
  expect(calls).toHaveLength(1)
})
