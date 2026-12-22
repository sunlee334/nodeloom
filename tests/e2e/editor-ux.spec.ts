import { expect, type Locator, type Page } from '@playwright/test'
import { test, saved } from './fixture'

test('노드 추가 메뉴에서 방향키, 한글 조합, 취소와 빈 검색 결과를 처리한다', async ({ ui: p }) => {
  const prompt = p.getByRole('textbox', { name: '장면 설명' })
  await prompt.click()
  await p.keyboard.press('a')
  await p.keyboard.press('Meta+k')
  await expect(prompt).toHaveText('a')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await p.mouse.click(80, 170)
  await p.keyboard.press('a')
  const menu = p.getByRole('dialog', { name: '노드 추가' })
  const search = menu.getByRole('combobox')
  await expect(search).toBeFocused()
  await search.fill('없는 종류')
  await search.press('Enter')
  await expect(menu.getByRole('status')).toContainText('일치하는 노드가 없습니다')
  await search.press('Escape')
  await expect(menu).toHaveCount(0)
  await p.getByRole('button', { name: '노드 추가' }).click()
  await expect(search).toHaveValue('')
  const selected = menu.getByRole('option', { selected: true })
  await search.fill('이미지')
  await search.press('ArrowUp')
  await expect(selected).toContainText('Image Analyzer')
  await search.press('ArrowDown')
  await expect(selected).toContainText('참조 이미지')
  await search.press('ArrowDown')
  await expect(selected).toContainText('Image Generator')
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(search).toBeFocused()
  await expect(p.locator('.nl-generate')).toHaveCount(1)
  await search.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect(p.locator('.nl-generate')).toHaveCount(2)
})

test('한글 조합을 끝내는 Enter로 이미지 멘션을 확정하지 않는다', async ({ ui: p }) => {
  const prompt = p.getByRole('textbox', { name: '장면 설명' })
  await prompt.click()
  await p.keyboard.insertText('@모델')
  const option = p.getByRole('option').filter({ hasText: '모델' })
  await expect(option).toBeVisible()
  await prompt.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: false })
  await expect(option).toBeVisible()
  await prompt.press('Enter')
  await expect(option).toHaveCount(0)
  await expect(p.locator('.react-flow__edge')).toHaveCount(4)
})

test('한글 조합을 끝내는 Enter 후에도 노드 이름을 계속 입력한다', async ({ ui: p }) => {
  const title = p.locator('.nl-generate .nl-title')
  await title.dblclick()
  const field = p.getByRole('textbox', { name: '노드 이름' })
  await field.fill('여름')
  await field.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: false })
  await expect(field).toBeFocused()
  await p.keyboard.insertText(' 바다')
  await field.press('Enter')
  await expect(title).toHaveText('여름 바다')
})

test('입력 포트에서 검색한 노드는 호환되는 방향으로 자동 연결된다', async ({ ui: p }) => {
  const port = await p.locator('.nl-generate .target').boundingBox()
  if (!port) throw new Error('입력 포트 없음')
  const x = port.x + port.width / 2
  const y = port.y + port.height / 2
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x - 65, y, { steps: 10 })
  await p.mouse.up()
  const menu = p.getByRole('dialog', { name: '연결할 노드 추가' })
  await expect(menu.getByRole('option', { name: /Image Analyzer/ })).toBeVisible()
  await expect(menu.getByRole('option', { name: /Output|Group|Note/ })).toHaveCount(0)
  await menu.getByRole('combobox').fill('분석')
  await p.keyboard.press('Enter')
  await expect(p.locator('.nl-analyze')).toBeVisible()
  await expect(p.locator('.react-flow__edge')).toHaveCount(4)
})

async function graph(page: Page) {
  await saved(page)
  const workspace = await (await page.request.get(new URL('/api/workspace', page.url()).href)).json()
  const { nodes, edges } = workspace.canvases[0]
  return { nodes, edges }
}

async function expectNodeInView(node: Locator) {
  await expect(node).toBeVisible()
  await expect
    .poll(() =>
      node.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const canvas = el.closest('.react-flow')!.getBoundingClientRect()
        return (
          box.width > 0 &&
          box.height > 0 &&
          box.left >= Math.max(0, canvas.left) &&
          box.top >= Math.max(0, canvas.top) &&
          box.right <= Math.min(innerWidth, canvas.right) &&
          box.bottom <= Math.min(innerHeight, canvas.bottom)
        )
      }),
    )
    .toBe(true)
}

test('이름과 종류로 그룹 안팎의 노드를 찾아 그래프 변경이나 실행 없이 이동한다', async ({ ui: p }) => {
  const requests: string[] = []
  p.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/(job|runs|plans)$/.test(r.url())) requests.push(r.url())
  })
  await p.locator('.nl-image .nl-title').first().click()
  await p.keyboard.press('Meta+g')
  await expect(p.locator('.nl-group')).toBeVisible()
  const before = await graph(p)
  const menu = p.getByRole('dialog', { name: '노드 찾기' })
  await p.keyboard.press('Control+k')
  await menu.getByRole('combobox').fill('generator')
  await p.keyboard.press('Enter')
  const portrait = p.locator('.nl-image').first()
  await expect(portrait).not.toBeInViewport()
  await p.locator('.nl-generate .nl-title').click({ trial: true })
  await p.keyboard.press('Meta+k')
  await menu.getByRole('combobox').fill('모델')
  await expect(menu.getByRole('option')).toContainText('Group')
  await menu.getByRole('option').click()
  await expectNodeInView(portrait)
  await p.getByRole('button', { name: '노드 찾기' }).click()
  await menu.getByRole('combobox').fill(' IMAGE ')
  await p.keyboard.press('ArrowDown')
  await expect(menu.getByRole('option', { selected: true })).toContainText('알프스')
  await p.keyboard.press('Enter')
  await expectNodeInView(p.locator('.nl-image').last())
  expect(await graph(p)).toEqual(before)
  expect(requests).toEqual([])
})

test('빈 캔버스에서 라이브러리, 이미지, 프롬프트로 시작하고 영문 도움말을 연다', async ({ ui: p }) => {
  await p.getByRole('button', { name: '캔버스 열기' }).click()
  await p.getByText('새 캔버스', { exact: true }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('첫 장면')
  await p.getByText('만들기', { exact: true }).click()
  await p.getByRole('button', { name: '라이브러리에서 선택' }).click()
  await expect(p.getByRole('dialog', { name: '이미지 라이브러리' })).toBeVisible()
  await p.keyboard.press('Escape')
  await p.getByRole('button', { name: '이미지 추가' }).click()
  await expect(p.getByLabel('이미지 업로드')).toHaveCount(1)
  await p.getByTitle('실행 취소').click()
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await p.getByRole('button', { name: 'Find node' }).click()
  await expect(p.getByRole('status')).toContainText('This canvas has no nodes.')
  await p.keyboard.press('Escape')
  await p.getByRole('button', { name: 'Write a prompt' }).click()
  await expect(p.getByRole('textbox', { name: 'Shared prompt' })).toBeVisible()
  await p.getByTitle('Keyboard shortcuts').click()
  await expect(p.getByRole('dialog')).toContainText('Ctrl+K')
})

test.describe('구독 도구가 있는 헤더', () => {
  test.use({
    subscription: {
      catalog: async () => ({ models: [] }),
      generate: async () => {
        throw new Error('편집 중에는 실행하지 않습니다.')
      },
    },
  })

  test('창 너비와 언어를 바꿔도 제목과 편집 도구가 겹치거나 잘리지 않는다', async ({ ui: p }) => {
    await p.getByRole('button', { name: '캔버스 열기' }).click()
    await p.getByPlaceholder('새 캔버스 이름').fill('A very long canvas name '.repeat(8))
    await p.getByText('변경 저장').click()
    await saved(p)
    for (const lang of ['ko', 'en']) {
      await p.locator('.language-picker select').selectOption(lang)
      for (const width of [1440, 1280, 1024, 860, 760, 390, 320]) {
        await p.setViewportSize({ width, height: 720 })
        const labels =
          lang === 'ko'
            ? ['저장됨', '전체 실행', '실행 범위 선택', '노드 추가', '노드 찾기', '실행 대기열']
            : ['Saved', 'Run all', 'Choose run scope', 'Add node', 'Find node', 'Run queue']
        for (const name of labels)
          await expect(p.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
        await expect(p.getByLabel(lang === 'ko' ? '인터페이스 언어' : 'Interface language')).toBeInViewport({
          ratio: 1,
        })
        await expect(p.getByText(/A very long canvas/)).toBeVisible()
        const covered = await p
          .locator('.topbar button:visible, .canvas-tools button:visible')
          .evaluateAll((buttons) =>
            buttons
              .filter((button) => {
                const box = button.getBoundingClientRect()
                return !button.contains(
                  document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
                )
              })
              .map((button) => button.outerHTML),
          )
        expect(covered, lang + ' ' + width).toEqual([])
      }
    }
  })
})

test('노드 문장 중간에서 연속으로 입력해도 커서가 끝으로 이동하지 않는다', async ({ ui: p }) => {
  await p.getByLabel('노드 추가', { exact: true }).click()
  await p.getByPlaceholder('노드 검색').fill('AI Assistant')
  await p.keyboard.press('Enter')
  const text = p.getByLabel('작업 지시')
  await text.fill('아침 풍경')
  await text.press('End')
  await text.press('ArrowLeft')
  await text.press('ArrowLeft')
  await text.pressSequentially('blue ')
  await expect(text).toHaveValue('아침 blue 풍경')
  await saved(p)
  await p.reload()
  await expect(text).toHaveValue('아침 blue 풍경')
})
