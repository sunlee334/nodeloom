import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import type { Asset, Workspace } from '../../shared/model'
import { saved, test } from './fixture'

test.use({
  subscription: {
    catalog: async () => ({
      models: [
        { id: 'test', label: 'Test', efforts: ['low'], defaultEffort: 'low', isDefault: true, vision: true },
      ],
    }),
    generate: async ({ count }) => ({
      images: Array(count).fill(await readFile('public/examples/alps.webp', 'base64')),
    }),
  },
})

async function workspace(p: Page): Promise<Workspace> {
  await saved(p)
  return (await p.request.get(new URL('/api/workspace', p.url()).href)).json()
}

async function generate(p: Page) {
  const gen = p.locator('.nl-generate')
  await gen.getByRole('button', { name: '이미지 생성', exact: true }).click()
  await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
  await expect(gen.locator('.nl-preview img')).toHaveAttribute('alt', '시안 1')
}

for (const pick of ['업로드', '라이브러리'] as const) {
  test('늦은 업로드 응답이 같은 위치의 최근 ' + pick + ' 선택을 덮지 않는다', async ({ ui: p }) => {
    const upload = p.getByLabel('이미지 업로드', { exact: true }).first()
    let started!: () => void, release!: () => void
    const pending = new Promise<void>((resolve) => {
      started = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await p.route(
      '**/api/assets',
      async (route) => {
        const response = await route.fetch()
        started()
        await gate
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    const buffer = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
      .png()
      .toBuffer()
    await upload.setInputFiles({ name: 'first.png', mimeType: 'image/png', buffer })
    await pending
    const expected = pick === '업로드' ? 'ridge' : '알프스'
    if (pick === '업로드') await upload.setInputFiles('public/examples/ridge.webp')
    else {
      await p.getByRole('button', { name: '라이브러리에서 선택' }).first().click()
      await p.getByRole('dialog').getByRole('button', { name: expected, exact: true }).dblclick()
    }
    const first = p.locator('.nl-image').first().locator('img')
    await expect(first).toHaveAttribute('alt', expected)
    const response = p.waitForResponse('**/api/assets')
    release()
    expect((await response).ok()).toBe(true)
    await p.locator('.library-btn').click()
    await expect(p.getByRole('dialog').getByRole('button', { name: 'first', exact: true })).toBeVisible()
    expect((await workspace(p)).canvases[0].nodes[0].data.title).toBe(expected)
  })
}

test('다른 캔버스에서 다시 시작해도 최신 입력으로 결과를 복원한다', async ({ ui: p }) => {
  await generate(p)
  await p.getByLabel('이미지 업로드', { exact: true }).last().setInputFiles('public/examples/ridge.webp')
  await expect(p.locator('.nl-image').last().locator('img')).toHaveAttribute('alt', 'ridge')
  const latest = (await workspace(p)).canvases[0].nodes[1].data.assetId
  await p.locator('.brand').click()
  await p.getByText('새 캔버스', { exact: true }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('복원 대상')
  await p.getByText('만들기', { exact: true }).click()
  await saved(p)
  await p.reload()
  await p.locator('.studio-btn').click()
  await p.getByRole('button', { name: '최신 입력', exact: true }).click()
  await p.getByRole('button', { name: '복원하기', exact: true }).click()
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.locator('.nl-image').last().locator('img')).toHaveAttribute('alt', 'ridge')
  expect((await workspace(p)).canvases[1].nodes[1].data.assetId).toBe(latest)
})

test('꺼낸 과거 시안에는 새로 생성한 광고의 원본을 자동으로 연결하지 않는다', async ({ ui: p }) => {
  await p.getByText('꺼내기', { exact: true }).click()
  await p.getByRole('combobox', { name: '이미지 역할' }).nth(1).fill('제품')
  await p.getByLabel('이미지 업로드', { exact: true }).nth(1).setInputFiles('public/examples/ridge.webp')
  await expect(p.locator('.nl-image').nth(1).locator('img')).toHaveAttribute('alt', 'ridge')
  await p.getByRole('checkbox', { name: /광고 모드/ }).check()
  await generate(p)
  await saved(p)
  await p.locator('.brand').click()
  await p.getByRole('button', { name: '광고 검수 및 내보내기' }).click()
  const review = p.getByRole('dialog')
  const product = review.getByRole('combobox', { name: '제품 원본' })
  await expect(product.locator('option:checked')).toHaveText('ridge')
  await review.getByLabel('검수할 시안').selectOption({ label: '알파인 룩 01' })
  await expect(product).toHaveValue('')
  await expect(review.getByRole('combobox', { name: '인물 원본' })).toHaveValue('')
  await expect(review.getByRole('button', { name: '검수 노드 추가' })).toBeDisabled()
})

for (const missing of [false, true]) {
  test(
    (missing ? '정보가 없는 이미지는' : '생성기가 삭제된 예제 시안은') + ' 검수 원본을 직접 고른다',
    async ({ ui: p }) => {
      await p.getByText('꺼내기', { exact: true }).click()
      await p.getByRole('combobox', { name: '이미지 역할' }).nth(1).fill('제품')
      await p.mouse.click(85, 160)
      await p.locator('.nl-generate .nl-title').click()
      await p.keyboard.press('Delete')
      await expect(p.locator('.nl-generate')).toHaveCount(0)
      await expect(p.locator('.nl-image')).toHaveCount(3)
      if (missing) {
        await p
          .getByLabel('이미지 업로드', { exact: true })
          .last()
          .setInputFiles('public/examples/ridge.webp')
        await expect(p.locator('.nl-image').last().locator('img')).toHaveAttribute('alt', 'ridge')
        const id = (await workspace(p)).canvases[0].nodes.at(-1)!.data.assetId
        await p.route('**/api/assets/resolve', async (route) => {
          const photos: Asset[] = await (await route.fetch()).json()
          await route.fulfill({ json: photos.filter((photo) => photo.id !== id) })
        })
        await p.reload()
      }
      await p.locator('.brand').click()
      await p.getByRole('button', { name: '광고 검수 및 내보내기' }).click()
      const review = p.getByRole('dialog')
      await review.getByLabel('검수할 시안').selectOption({ label: missing ? 'ridge' : '알파인 룩 01' })
      expect(await review.getByRole('combobox', { name: '제품 원본' }).inputValue()).toBe('')
      await expect(review.getByRole('combobox', { name: '인물 원본' })).toHaveValue('')
      await expect(review.getByText(/원본을 직접 선택하세요/)).toBeVisible()
    },
  )
}

test('예제 인물의 원본 파일을 다시 업로드해도 제품으로 함께 쓸 수 없다', async ({ ui: p }) => {
  const gen = p.locator('.nl-generate')
  await gen.getByRole('checkbox', { name: /광고 모드/ }).check()
  await p.getByRole('combobox', { name: '이미지 역할' }).last().fill('제품')
  await p.getByLabel('이미지 업로드', { exact: true }).last().setInputFiles('public/examples/model.webp')
  await expect(p.locator('.nl-image').last().locator('img')).toHaveAttribute('alt', 'model')
  const [a, b] = (await workspace(p)).canvases[0].nodes
  expect(a.data.assetId).not.toBe(b.data.assetId)
  await expect(gen).toContainText('서로 다른 원본 사진')
  await gen.getByRole('button', { name: '이미지 생성', exact: true }).click()
  await expect(p.locator('.toast')).toContainText('서로 다른 원본 사진')
})

test('광고 검수에서 같은 원본을 인물과 제품으로 중복 선택할 수 없다', async ({ ui: p }) => {
  await p.getByLabel('이미지 업로드', { exact: true }).last().setInputFiles('public/examples/model.webp')
  await expect(p.locator('.nl-image').last().locator('img')).toHaveAttribute('alt', 'model')
  await saved(p)
  await p.locator('.brand').click()
  await p.getByRole('button', { name: '광고 검수 및 내보내기' }).click()
  const review = p.getByRole('dialog')
  const person = review.getByRole('combobox', { name: '인물 원본' })
  const product = review.getByRole('combobox', { name: '제품 원본' })
  const add = review.getByRole('button', { name: '검수 노드 추가' })
  await person.selectOption({ label: '모델' })
  await expect(product.getByRole('option', { name: 'model', exact: true })).toHaveCount(0)
  await expect(add).toBeDisabled()
  await person.selectOption('')
  await product.selectOption({ label: 'model' })
  await expect(person.getByRole('option', { name: '모델', exact: true })).toHaveCount(0)
  await expect(add).toBeDisabled()
  await expect(review).toContainText('서로 다른 원본 사진')
})

test('생성된 사진과 재업로드한 사본을 검수할 때 대기열에 원본 변경 안내를 표시한다', async ({ ui: p }) => {
  await generate(p)
  await p.getByLabel('이미지 업로드', { exact: true }).last().setInputFiles('public/examples/alps.webp')
  await expect(p.locator('.nl-image').last().locator('img')).toHaveAttribute('alt', 'alps')
  await saved(p)
  await p.locator('.brand').click()
  await p.getByRole('button', { name: '광고 검수 및 내보내기' }).click()
  const review = p.getByRole('dialog')
  await review.getByLabel('검수할 시안').selectOption({ label: '모델' })
  await review.getByRole('combobox', { name: '인물 원본' }).selectOption({ label: '시안 1' })
  await review.getByRole('combobox', { name: '제품 원본' }).selectOption({ label: 'alps' })
  await review.getByRole('button', { name: '검수 노드 추가' }).click()
  await p.locator('.nl-analyze .nl-action').click()
  await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
  await p.getByRole('button', { name: '실행 대기열' }).click()
  await expect(p.locator('.run-error')).toContainText('서로 다른 원본 사진')
})

for (const lines of [1, 2]) {
  test(`장면 설명 맨 앞에서 Enter를 ${lines}번 누르면 다시 열어도 빈 줄이 남는다`, async ({ ui: p }) => {
    const edit = p.getByRole('textbox', { name: '장면 설명' })
    await edit.click()
    await p.keyboard.type('ABC')
    await p.keyboard.press('Home')
    for (let i = 0; i < lines; i++) await p.keyboard.press('Enter')
    const expected = '\n'.repeat(lines) + 'ABC'
    expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe(expected)
    await p.reload()
    await expect(edit).toBeVisible()
    expect(await edit.textContent()).toBe(expected)
    await edit.focus()
    await p.keyboard.press('Meta+ArrowDown')
    await p.keyboard.press('Home')
    await p.keyboard.press('Enter')
    expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('\n' + expected)
  })
}

test('장면 설명에서 두 번 누른 Enter는 줄바꿈 두 개로 저장된다', async ({ ui: p }) => {
  const edit = p.getByRole('textbox', { name: '장면 설명' })
  await edit.click()
  await p.keyboard.type('alpha')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Enter')
  await p.keyboard.type('bravo')
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('alpha\n\nbravo')
})

test('장면 설명은 한글 조합 중 Enter를 무시하고 붙여넣은 빈 줄과 실행 취소를 유지한다', async ({ ui: p }) => {
  const edit = p.getByRole('textbox', { name: '장면 설명' })
  await edit.click()
  await p.keyboard.insertText('처음')
  await edit.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await edit.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: false })
  await p.context().grantPermissions(['clipboard-write', 'clipboard-read'])
  await p.evaluate(() => navigator.clipboard.writeText('장면\n\n끝'))
  await p.keyboard.press('Meta+v')
  await expect(edit).toContainText('끝')
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('처음장면\n\n끝')
  await p.keyboard.press('Meta+z')
  await expect(edit).toHaveText('처음')
})

test('구형 편집 명령 없이 서식은 빼고 빈 줄을 붙여넣은 뒤 실행 취소한다', async ({ ui: p }) => {
  await p.evaluate(() => {
    document.execCommand = () => false
  })
  const edit = p.getByRole('textbox', { name: '장면 설명' })
  await edit.click()
  await p.keyboard.insertText('처음')
  await p.keyboard.press('Enter')
  await p.context().grantPermissions(['clipboard-write', 'clipboard-read'])
  await p.evaluate(() =>
    navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob(['가\n\n나'], { type: 'text/plain' }),
        'text/html': new Blob(['<b>가</b><br><br>나'], { type: 'text/html' }),
      }),
    ]),
  )
  await p.keyboard.press('Meta+v')
  await expect(edit).toContainText('나')
  await expect(edit.locator('b')).toHaveCount(0)
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('처음\n가\n\n나')
  await p.keyboard.press('Meta+z')
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('처음\n')
})

test('붙여넣은 마지막 빈 줄을 다시 열고 이어서 입력할 수 있다', async ({ ui: p }) => {
  const edit = p.getByRole('textbox', { name: '장면 설명' })
  await edit.click()
  await p.context().grantPermissions(['clipboard-write', 'clipboard-read'])
  await p.evaluate(() => navigator.clipboard.writeText('첫 줄\n\n'))
  await p.keyboard.press('Meta+v')
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('첫 줄\n\n')
  await p.reload()
  await edit.focus()
  await p.keyboard.press('Meta+ArrowDown')
  await p.keyboard.insertText('끝')
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('첫 줄\n\n끝')
})

async function replaceWithMention(p: Page) {
  const edit = p.getByRole('textbox', { name: '장면 설명' })
  await edit.click()
  await p.keyboard.insertText('앞X뒤')
  await p.keyboard.press('ArrowLeft')
  await p.keyboard.press('Shift+ArrowLeft')
  await p.locator('.nl-generate').getByRole('button', { name: '이미지 멘션' }).click()
  await expect(edit).toHaveText('앞@뒤')
  return edit
}

test('구형 편집 명령 없이 멘션 버튼으로 선택한 글자를 바꾸고 연결을 유지한다', async ({ ui: p }) => {
  await p.evaluate(() => {
    Reflect.deleteProperty(Document.prototype, 'execCommand')
  })
  const edit = await replaceWithMention(p)
  await p.keyboard.press('Meta+z')
  await expect(edit).toHaveText('앞X뒤')
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('앞X뒤')
  await p.keyboard.press('Meta+Shift+z')
  await expect(edit).toHaveText('앞@뒤')
  await p.keyboard.insertText('모')
  await expect(edit).toHaveText('앞@모뒤')
  await p.keyboard.press('Meta+z')
  await expect(edit).toHaveText('앞@뒤')
  await p.keyboard.press('Meta+z')
  await expect(edit).toHaveText('앞X뒤')
  await p.keyboard.press('Meta+Shift+z')
  await expect(edit).toHaveText('앞@뒤')
  await p.getByRole('option').filter({ hasText: '모델' }).click()
  await expect(edit).toHaveText('앞@모델 뒤')
  await saved(p)
  await p.reload()
  await expect(edit).toHaveText('앞@모델 뒤')
  await expect(p.locator('.react-flow__edge')).toHaveCount(4)
})

test('멘션 검색어를 취소하고 다시 실행하면 멘션 기호와 입력한 글자가 모두 복원된다', async ({ ui: p }) => {
  const edit = await replaceWithMention(p)
  await p.keyboard.press('Meta+z')
  await p.keyboard.press('Meta+Shift+z')
  await p.keyboard.insertText('모')
  await expect(edit).toHaveText('앞@모뒤')
  await p.keyboard.press('Meta+z')
  await p.keyboard.press('Meta+Shift+z')
  await expect(edit).toHaveText('앞@모뒤')
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('앞@모뒤')
})

test('멘션을 확정한 뒤 연속으로 취소하고 다시 실행해도 앞뒤 글자가 섞이지 않는다', async ({ ui: p }) => {
  const edit = await replaceWithMention(p)
  await p.getByRole('option').filter({ hasText: '모델' }).click()
  await expect(edit).toHaveText('앞@모델 뒤')
  await p.keyboard.press('Meta+z')
  await expect(edit).toHaveText('앞@뒤')
  await p.keyboard.press('Meta+z')
  await p.keyboard.press('Meta+Shift+z')
  await expect(edit).toHaveText('앞X뒤')
  expect((await workspace(p)).canvases[0].nodes.at(-1)?.data.text).toBe('앞X뒤')
})
