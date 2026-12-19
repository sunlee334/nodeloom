import { expect } from '@playwright/test'
import { saved, test } from './fixture'

test('생성 노드의 얼굴 우선과 자연스러운 사진은 따로 저장되고 언어를 바꿔도 요청이 같다', async ({
  ui: p,
}) => {
  const generator = p.locator('.nl-generate')
  const face = generator.getByRole('checkbox', { name: '얼굴 우선' })
  const natural = generator.getByRole('checkbox', { name: '자연스러운 사진' })
  await expect(face).toBeChecked()
  await expect(natural).toBeChecked()
  await p.getByLabel('Image Generator 상세 설정').click()
  const prompt = p.locator('.inspector .compiled')
  await expect(prompt).toContainText('얼굴 기준은 이미지 1이다')
  await expect(prompt).toContainText('피부 결')
  const original = await prompt.textContent()
  await natural.uncheck()
  await expect(prompt).toContainText('얼굴 기준은 이미지 1이다')
  await expect(prompt).not.toContainText('피부 결')
  await natural.check()
  await face.uncheck()
  await expect(prompt).not.toContainText('얼굴 기준')
  await expect(prompt).toContainText('피부 결')
  await saved(p)
  await p.reload()
  await expect(face).not.toBeChecked()
  await expect(natural).toBeChecked()
  await p.getByLabel('Image Generator 상세 설정').click()
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await generator.getByRole('checkbox', { name: 'Face priority' }).check()
  await expect(generator.getByRole('checkbox', { name: 'Natural photo' })).toBeChecked()
  expect(await prompt.textContent()).toBe(original)
})
