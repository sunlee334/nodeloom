import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { test } from './fixture'

for (const queued of [false, true]) {
  test.describe(queued ? '대기열 실행' : '직접 실행', () => {
    if (queued)
      test.use({
        subscription: {
          catalog: async () => ({ models: [] }),
          generate: async () => {
            throw new Error('Unexpected generation request')
          },
        },
      })

    test('라이브러리에서 살펴본 원본은 직접 열 때만 Result Studio에 포함한다', async ({ ui: p }) => {
      const name = '단독이미지'.normalize('NFD')
      const buffer = await readFile('public/examples/model.webp')
      const response = await p.request.post(new URL('/api/assets', p.url()).href, {
        multipart: { file: { name: name + '.webp', mimeType: 'image/webp', buffer } },
      })
      await expect(response).toBeOK()
      await p.reload()
      await expect(p.locator('.studio-btn')).toBeVisible()
      const fullLists: string[] = []
      p.on('request', (r) => {
        if (r.method() === 'GET' && new URL(r.url()).pathname === '/api/assets') fullLists.push(r.url())
      })
      const studio = p.getByRole('dialog', { name: 'Result Studio' })
      async function checkScope() {
        await p.locator('.studio-btn').click()
        await expect(studio.getByLabel('결과 검색')).toHaveAccessibleDescription(/라이브러리/)
        await expect(studio.locator('.studio-count')).toHaveText('이미지 4장')
        await studio.getByLabel('결과 검색').fill(name)
        await expect(studio.locator('.studio-count')).toContainText('검색 결과 0장')
        await studio.getByLabel('닫기', { exact: true }).click()
      }
      await checkScope()
      const library = p.getByRole('dialog', { name: '이미지 라이브러리' })
      await p.locator('.library-btn').click()
      await library.getByLabel('라이브러리 검색').fill('단독이미지')
      await library.getByRole('button', { name, exact: true }).click()
      await library.getByLabel('닫기', { exact: true }).click()
      await checkScope()

      await p.locator('.library-btn').click()
      await library.getByLabel('라이브러리 검색').fill(name)
      await library.getByRole('button', { name: '원본 보기' }).click()
      await p.locator('.lightbox').getByRole('button', { name: 'Result Studio' }).click()
      await expect(studio.locator('.studio-count')).toHaveText('이미지 5장')
      await expect(studio.locator('.studio-navigation h3')).toHaveText(name)
      await studio.getByLabel('결과 검색').fill('단독이미지')
      await expect(studio.locator('.studio-navigation h3')).toHaveText(name)
      await studio.getByLabel('닫기', { exact: true }).click()
      await checkScope()
      expect(fullLists).toEqual([])
    })

    test('라이브러리와 Result Studio는 조합형과 분리형 한글을 같은 이름으로 찾는다', async ({ ui: p }) => {
      for (const [opener, label, grid] of [
        ['.library-btn', '라이브러리 검색', '.assets .photo'],
        ['.studio-btn', '결과 검색', '.studio-grid button'],
      ]) {
        await p.locator(opener).click()
        for (const query of ['모델', '모델'.normalize('NFD')]) {
          await p.getByLabel(label).fill(query)
          await expect(p.locator(grid)).toHaveText(['모델'])
        }
        await p.getByRole('dialog').getByLabel('닫기', { exact: true }).click()
      }
    })
  })
}

test('다른 캔버스의 이미지는 저장한 버전의 미리보기만 결과에 남는다', async ({ ui: p }) => {
  await p.locator('.studio-btn').click()
  const studio = p.getByRole('dialog', { name: 'Result Studio' })
  await studio.getByRole('button', { name: '캔버스 버전' }).click()
  await studio.getByLabel('버전 이름').fill('첫 시안')
  await studio.getByRole('button', { name: '버전 저장' }).click()
  await expect(studio.getByRole('status')).toContainText('첫 시안')
  await studio.getByLabel('닫기', { exact: true }).click()
  await p.locator('.brand').click()
  await p.getByText('새 캔버스', { exact: true }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('빈 캔버스')
  await p.getByText('만들기', { exact: true }).click()
  await p.locator('.studio-btn').click()
  await expect(studio.locator('.studio-grid button')).toHaveText(['알파인 룩 01'])
})

test('캔버스와 노드, 가이드, 멘션을 분리형 한글로 검색한다', async ({ ui: p }) => {
  await p.locator('.brand').click()
  const dialog = p.getByRole('dialog')
  await dialog.getByRole('searchbox').fill('룩북'.normalize('NFD'))
  await expect.soft(dialog.getByText('알파인 룩북', { exact: true })).toBeVisible()
  await dialog.getByLabel('닫기', { exact: true }).click()
  await p.getByRole('button', { name: '노드 추가' }).click()
  await dialog.getByRole('combobox').fill('이미지'.normalize('NFD'))
  await expect.soft(dialog.getByRole('option', { selected: true })).toContainText('참조 이미지')
  await p.keyboard.press('Escape')
  await p.locator('.character-btn').click()
  await dialog.getByRole('button', { name: '일관성 가이드' }).click()
  await dialog.getByLabel('가이드 검색').fill('정면 기준'.normalize('NFD'))
  await expect.soft(dialog.getByRole('checkbox', { name: /F00/ })).toBeVisible()
  await dialog.getByLabel('닫기', { exact: true }).click()
  const prompt = p.getByRole('textbox', { name: '장면 설명' })
  await prompt.click()
  await p.keyboard.insertText('@모델'.normalize('NFD'))
  await expect(p.getByRole('option').filter({ hasText: '모델' })).toBeVisible()
  await prompt.press('Enter')
  await expect(prompt).toHaveText('@모델')
})
