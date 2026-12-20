import { expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { SubscriptionRequest } from '../../shared/chatgpt'
import { requestPreview } from '../../shared/graph/engine'
import { saved, test, workspaceDraft } from './fixture'

const calls: SubscriptionRequest[] = []
const result = JSON.stringify({
  head: { status: 'observed', photos: [1], text: '둥근 이마' },
  eyes: { status: 'conflict', photos: [1, 2], text: '조명에 따라 다름', suggestion: '짙은 홍채' },
  legs: { status: 'unknown', photos: [], text: '보이지 않음', suggestion: '긴 다리' },
  nose: { status: 'observed', photos: [3], text: '잘못된 근거' },
})
test.use({
  subscription: {
    catalog: async () => ({
      models: [
        {
          id: 'vision',
          label: 'Vision',
          isDefault: true,
          efforts: ['low'],
          defaultEffort: 'low',
          vision: true,
        },
      ],
    }),
    generate: async (request) => {
      calls.push(request)
      if (request.kind === 'generate') {
        const photo = calls.length === 2 ? 'ridge' : 'glacier'
        return { images: [await readFile('public/examples/' + photo + '.webp', 'base64')] }
      }
      return { images: [], text: '```json\n' + result + '\n```' }
    },
  },
})

async function analyze(p: Page, beforeRun?: () => Promise<void>) {
  calls.length = 0
  const dialog = p.getByRole('dialog')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  await p.locator('.character-btn').click()
  await button('특징 추출').click()
  await expect(button('분석 노드 추가')).toBeDisabled()
  await button('모델').click()
  await button('알파인 룩 01').click()
  await button('분석 노드 추가').click()
  const analyzer = p.locator('.nl-analyze')
  await beforeRun?.()
  await analyzer.getByRole('button', { name: '이미지 분석', exact: true }).click()
  expect(calls).toHaveLength(0)
  await button('실행').click()
  await analyzer.getByRole('button', { name: '추출한 특징 검토' }).click()
  await expect(button('이미지 가이드 추가')).toBeEnabled()
  expect(calls).toHaveLength(1)
  expect(calls[0].kind).toBe('analyze')
  expect(calls[0].images).toHaveLength(2)
  expect(calls[0].prompt).not.toMatch(/알파인 룩|모델/)
  return { button, dialog }
}

test('원본 이름과 역할을 바꿔 분석해도 같은 결과를 다시 열 수 있다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p, async () => {
    await p.locator('.nl-image').getByText('원본 사진 1', { exact: true }).dblclick()
    await p.getByLabel('노드 이름').fill('정면 기준')
    await p.getByLabel('노드 이름').press('Enter')
    const side = p.locator('.nl-image').filter({ hasText: '원본 사진 2' })
    const role = side.getByRole('combobox', { name: '이미지 역할' })
    await role.fill('인물')
    await role.press('Tab')
  })
  await expect(dialog.getByLabel('고정 프롬프트')).toHaveValue(/둥근 이마/)
  await saved(p)
  await p.reload()
  await p.locator('.nl-analyze').getByRole('button', { name: '추출한 특징 검토' }).click()
  await expect(button('이미지 가이드 추가')).toBeEnabled()
  await expect(dialog.getByLabel('고정 프롬프트')).toHaveValue(/둥근 이마/)
  expect(calls).toHaveLength(1)
})

test('원본·관찰 및 선택한 추정 제안만 각도별 이미지 노드에 전달하고 실행은 별도로 승인한다', async ({
  ui: p,
}) => {
  const { dialog, button } = await analyze(p)
  const prompt = dialog.getByLabel('고정 프롬프트', { exact: true })
  await expect(prompt).toHaveValue(/둥근 이마/)
  await expect(prompt).not.toHaveValue(/짙은 홍채|긴 다리|잘못된 근거|조명/)
  await button('원본 사진 2 보기').click()
  await expect(dialog.getByRole('img', { name: '원본 사진 2' })).toBeVisible()
  await button('얼굴 · 5').click()
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(5)
  await button('전신 · 3').click()
  await dialog.getByRole('checkbox', { name: /J02/ }).uncheck()
  await dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ }).check()
  const legChoice = dialog.getByRole('checkbox', { name: /추정 제안 · 허벅지/ })
  await legChoice.check()
  await dialog.getByRole('textbox', { name: /추정 제안 · 허벅지/ }).fill(' ')
  await expect(legChoice).not.toBeChecked()
  await expect(legChoice).toBeDisabled()
  await dialog.getByRole('textbox', { name: /추정 제안 · 눈매/ }).fill('검은 홍채')
  await dialog.getByText('관찰 내용과 근거 사진 검토').click()
  const head = dialog.getByRole('textbox', { name: /두상/ })
  await head.fill('x'.repeat(2049))
  await expect(button('이미지 가이드 추가')).toBeDisabled()
  await head.fill('넓은 이마')
  await expect(prompt).toHaveValue(/검은 홍채/)
  const download = p.waitForEvent('download')
  await button('Markdown 내려받기').click()
  const md = await readFile(await (await download).path(), 'utf8')
  expect(md).toContain('사진 간 차이 · 사진 1, 2')
  expect(md).toContain('검은 홍채')
  expect(md).not.toContain('잘못된 근거')
  await button('이미지 가이드 추가').click()
  const { workspace } = await workspaceDraft(p)
  const canvas = workspace.canvases.find((canvas) => canvas.id === workspace.active)!
  const nodes = canvas.nodes.filter((node) => node.data.character === 'guide')
  expect(nodes.map((node) => node.data.title.slice(0, 3))).toEqual(['J01', 'J03'])
  const analyzer = canvas.nodes.find((node) => node.data.character === 'reference')!
  for (const node of nodes) {
    const input = requestPreview(canvas, node.id)
    expect(input.images).toEqual(requestPreview(canvas, analyzer.id).images)
    expect(input.text).toContain('검은 홍채')
    expect(input.text).toContain('넓은 이마')
    expect(input.text).not.toMatch(/짙은 홍채|긴 다리|잘못된 근거|조명에 따라 다름/)
  }
  expect(calls).toHaveLength(1)
})

test('완성 컷을 검토하고 고른 레퍼런스로 다른 캔버스에서도 같은 인물의 새 장면을 만든다', async ({
  ui: p,
}) => {
  const { dialog, button } = await analyze(p)
  await button('전신 · 3').click()
  await dialog.getByRole('checkbox', { name: /J03/ }).uncheck()
  await dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ }).check()
  await button('이미지 가이드 추가').click()
  const guides = p.locator('.nl-generate').filter({ hasText: /J0[12]/ })
  await expect(guides).toHaveCount(2)
  for (let i = 0; i < 2; i++) {
    const node = guides.nth(i)
    await node.getByRole('button', { name: '이미지 생성', exact: true }).click()
    await button('실행').click()
    await expect(node.getByRole('button', { name: '비교표 보기' })).toBeVisible()
    expect(calls[i + 1].images).toEqual(calls[0].images)
    expect(calls[i + 1].prompt).toContain('짙은 홍채')
    expect(calls[i + 1].prompt).not.toMatch(/긴 다리|잘못된 근거/)
  }
  await p.reload()
  await guides.first().getByRole('button', { name: '비교표 보기' }).click()
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1)
  await dialog.getByRole('checkbox', { name: /J01/ }).uncheck()
  await expect(button('새 장면에 사용 · 0/15')).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /J02/ }).check()
  const reference = (await dialog.getByRole('img', { name: /J02/ }).getAttribute('src'))!.split('/').pop()
  await button('새 장면에 사용 · 1/15').click()
  const traits = await dialog.getByLabel('고정 프롬프트').inputValue()
  expect(traits).toMatch(/둥근 이마[\s\S]*짙은 홍채/)
  expect(traits).not.toMatch(/긴 다리|잘못된 근거|옆모습|정면|J02/)
  await expect(button('새 장면 노드 추가')).toBeDisabled()
  await dialog.getByLabel('새 장면 설명').fill('첫 캔버스에서만 쓰는 의상')
  await dialog.getByLabel('프로필 이름').fill('재사용할 인물')
  await button('새 프로필 저장').click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  const { workspace } = await workspaceDraft(p)
  expect(workspace.profiles).toMatchObject([{ assetIds: [reference], appearance: traits }])
  await p.keyboard.press('Escape')
  await p.locator('.brand').click()
  await p.getByText('새 캔버스', { exact: true }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('별도의 장면')
  await p.getByText('만들기', { exact: true }).click()
  await p.locator('.character-btn').click()
  await button('일관성 가이드').click()
  await button('프로필').click()
  await button('프로필 적용').click()
  await button('같은 인물로 새 장면').click()
  await expect(dialog.getByLabel('고정 프롬프트')).toHaveValue(traits)
  await expect(dialog.getByLabel('새 장면 설명')).toHaveValue('')
  await dialog.getByLabel('새 장면 설명').fill('카페에서 책을 읽는 모습')
  await button('새 장면 노드 추가').click()
  const { workspace: saved } = await workspaceDraft(p)
  const graph = saved.canvases.find(({ id }) => id === saved.active)!
  const shot = graph.nodes.find(({ data }) => data.character === 'scene')!
  expect(requestPreview(graph, shot.id).images).toEqual([reference])
  await p.locator('.nl-generate').getByRole('button', { name: '이미지 생성', exact: true }).click()
  expect(calls).toHaveLength(3)
  await button('실행').click()
  await expect(p.locator('.nl-generate .nl-preview img')).toBeVisible()
  expect(calls).toHaveLength(4)
  expect(calls[3].images).toHaveLength(1)
  expect(calls[3].prompt).toContain(traits)
  expect(calls[3].prompt).toContain('카페에서 책을 읽는 모습')
  expect(calls[3].prompt).not.toMatch(/새로운 가상|첫 캔버스|잘못된 근거|긴 다리/)
})

test('새로고침 후 분석 결과를 영어로 열고 원본 순서를 보존한 채 새 프로필로 저장한다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p)
  const { workspace } = await workspaceDraft(p)
  const graph = workspace.canvases[0]
  const ids = requestPreview(
    graph,
    graph.nodes.find((node) => node.data.character === 'reference')!.id,
  ).images
  await p.reload()
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await p.setViewportSize({ width: 390, height: 780 })
  await p.locator('.character-btn').click()
  await button('Extract traits').click()
  await button('Result 1 · 2 sources').click()
  await expect(button('Add image guides')).toBeEnabled()
  expect(await dialog.locator('.dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
  const prompt = await dialog.getByLabel('Fixed prompt', { exact: true }).inputValue()
  await button('Save profile or customize guides').click()
  await dialog.getByLabel('Profile name').fill('New character')
  await button('Save new profile').click()
  await expect(dialog).toContainText('Saved profile')
  await button('Remove approved photo 1').click()
  await expect(dialog.getByLabel('Fixed prompt')).toHaveValue('')
  const response = await p.request.get(new URL('/api/workspace', p.url()).href)
  expect((await response.json()).profiles).toMatchObject([{ assetIds: ids, appearance: prompt }])
  expect(calls).toHaveLength(1)
})

test('원본이 바뀌면 추출된 줄을 제거하고 사용자가 별도로 추가한 문장은 남긴다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p)
  await dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ }).check()
  await button('프로필 저장 및 가이드 맞춤 설정').click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  const [head, eyes] = (await fixed.inputValue()).split('\n')
  await fixed.fill([head, '사용자가 직접 작성한 문장', eyes].join('\n'))
  await button('확정 사진 1 제거').click()
  await expect(fixed).toHaveValue('사용자가 직접 작성한 문장')
  expect(calls).toHaveLength(1)
})

async function runScene(p: Page) {
  const before = calls.length
  await p.getByRole('button', { name: '새 장면 노드 추가' }).click()
  const scene = p.locator('.nl-generate').filter({ hasText: '같은 인물의 새 장면' })
  await scene.getByRole('button', { name: '이미지 생성', exact: true }).click()
  expect(calls).toHaveLength(before)
  await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
  await expect(scene.locator('.nl-preview img')).toBeVisible()
  expect(calls).toHaveLength(before + 1)
  return calls[before]
}

for (const source of ['비교표', '프로필']) {
  test(`${source}의 여러 줄 사이에 쓴 문장만 사진 교체 후 새 프로필과 장면에 남긴다`, async ({ ui: p }) => {
    const { dialog, button } = await analyze(p)
    await dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ }).check()
    await button('전신 · 3').click()
    await button('이미지 가이드 추가').click()
    const guide = p.locator('.nl-generate').filter({ hasText: 'J01' })
    await guide.getByRole('button', { name: '이미지 생성', exact: true }).click()
    await button('실행').click()
    await guide.getByRole('button', { name: '비교표 보기' }).click()
    await button('새 장면에 사용 · 1/15').click()
    const fixed = dialog.getByLabel('고정 프롬프트')
    const original = await fixed.inputValue()
    expect(original).toMatch(/둥근 이마\n.*짙은 홍채/)
    if (source === '프로필') {
      await dialog.getByLabel('프로필 이름').fill('첫 인물')
      await button('새 프로필 저장').click()
      await expect(dialog).toContainText('프로필을 저장했습니다')
      await button('프로필').click()
      await button('프로필 적용').click()
      await button('캔버스').click()
    }
    await fixed.fill(original.replace('\n', '\n직접 쓴 특징\n'))
    await button('모델').click()
    await button('확정 사진 1 제거').click()
    await dialog.getByLabel('프로필 이름').fill('새 인물')
    await button('새 프로필 저장').click()
    await expect(dialog).toContainText('프로필을 저장했습니다')
    await dialog.getByLabel('새 장면 설명').fill('해변에서 산책')
    const request = await runScene(p)
    expect(request.images).toEqual([calls[0].images[0]])
    expect(request.prompt).toContain('직접 쓴 특징')
    expect(request.prompt).not.toMatch(/둥근 이마|짙은 홍채/)
    const { workspace } = await workspaceDraft(p)
    expect(workspace.profiles?.at(-1)?.appearance).toBe('직접 쓴 특징')
    if (source === '프로필') expect(workspace.profiles?.[0].appearance).toBe(original)
  })
}

test('프로필에서 온 줄만 원본 수만큼 지우고 직접 고친 줄과 덧붙인 같은 문장은 남긴다', async ({ ui: p }) => {
  const dialog = p.getByRole('dialog')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  await p.locator('.character-btn').click()
  await button('일관성 가이드').click()
  await button('모델').click()
  await button('알파인 룩 01').click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  await fixed.fill('갈색\n검은 눈\n갈색')
  await dialog.getByLabel('프로필 이름').fill('원본')
  await button('새 프로필 저장').click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  const edited = '갈색\n검은 눈과 올리브색 피부\n갈색\n갈색'
  await fixed.fill(edited)
  await button('확정 사진 1 제거').click()
  await expect(fixed).toHaveValue(edited)
  await button('확정 사진 1 제거').click()
  expect(await fixed.inputValue()).toBe('검은 눈과 올리브색 피부\n갈색')
})

test('같은 분석에서 선택을 바꾸고 특징을 편집하면 직접 쓴 문장과 함께 새 장면에 반영한다', async ({
  ui: p,
}) => {
  const { dialog, button } = await analyze(p)
  const eyes = dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ })
  await eyes.check()
  await button('프로필 저장 및 가이드 맞춤 설정').click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  await fixed.fill((await fixed.inputValue()).replace('\n', '\n직접 쓴 특징\n'))
  const snapshot = await fixed.inputValue()
  await dialog.getByLabel('프로필 이름').fill('처음 저장한 인물')
  await button('새 프로필 저장').click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  await button('같은 인물로 새 장면').click()
  await dialog.getByLabel('새 장면 설명').fill('바닷가에서 독서')
  await button('특징 추출').click()
  await eyes.uncheck()
  await dialog.getByRole('checkbox', { name: /추정 제안 · 허벅지/ }).check()
  await dialog.getByRole('textbox', { name: /추정 제안 · 허벅지/ }).fill('긴 종아리')
  await dialog.getByText('관찰 내용과 근거 사진 검토').click()
  await dialog.getByRole('textbox', { name: /두상/ }).fill('넓은 이마')
  await button('일관성 가이드').click()
  const request = await runScene(p)
  expect(request.images).toEqual(calls[0].images)
  expect(request.prompt).toContain('직접 쓴 특징')
  expect(request.prompt).toContain('바닷가에서 독서')
  expect(request.prompt).not.toMatch(/짙은 홍채|둥근 이마|긴 다리/)
  expect(request.prompt).toContain('긴 종아리')
  expect(request.prompt).toContain('넓은 이마')
  expect(calls).toHaveLength(2)
  const { workspace } = await workspaceDraft(p)
  expect(workspace.profiles).toMatchObject([{ appearance: snapshot }])
})

test('여러 줄인 특징을 검토할 때 가이드에서 고친 줄을 되살리거나 옮기지 않는다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p)
  const head = dialog.getByRole('textbox', { name: /두상/ })
  const details = dialog.getByText('관찰 내용과 근거 사진 검토')
  await details.click()
  await head.fill('둥근 이마\n검은 헤어라인')
  await button('프로필 저장 및 가이드 맞춤 설정').click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  const original = await fixed.inputValue()
  const edited = original.replace('검은 헤어라인', '갈색 헤어라인')
  await fixed.fill(edited)
  async function review(value: string) {
    await button('특징 추출').click()
    await details.click()
    await head.fill(value)
    await button('일관성 가이드').click()
    return fixed.inputValue()
  }
  const expected = edited.replace('둥근 이마', '넓은 이마')
  expect(await review('넓은 이마\n검은 헤어라인')).toBe(expected)
  expect(await review('넓은 이마\n긴 앞머리\n검은 헤어라인')).toBe(expected.replace('\n', '\n긴 앞머리\n'))
  await fixed.fill((await fixed.inputValue()).replace('\n', '\n직접 쓴 특징\n'))
  expect(await review('넓은 이마\n검은 헤어라인')).toBe(expected.replace('\n', '\n직접 쓴 특징\n'))
  expect(calls).toHaveLength(1)
})

test('두 특징에 같은 줄이 있으면 검토에서 수정한 쪽만 바뀐다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p)
  await dialog.getByText('관찰 내용과 근거 사진 검토').click()
  await dialog.getByRole('textbox', { name: /두상/ }).fill('둥근 이마\n왼쪽이 높음')
  await dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ }).check()
  const eyes = dialog.getByRole('textbox', { name: /추정 제안 · 눈매/ })
  await eyes.fill('짙은 홍채\n왼쪽이 높음')
  await button('프로필 저장 및 가이드 맞춤 설정').click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  const draft = (await fixed.inputValue()) + '\n직접 쓴 특징'
  await fixed.fill(draft)
  await button('특징 추출').click()
  await eyes.fill('짙은 홍채\n오른쪽이 높음')
  await button('일관성 가이드').click()
  expect(await fixed.inputValue()).toBe(draft.replace('홍채\n왼쪽', '홍채\n오른쪽'))
  await button('특징 추출').click()
  await eyes.fill('짙은 홍채\n왼쪽이 높음')
  await button('일관성 가이드').click()
  await fixed.fill(draft.replace('왼쪽이 높음', '직접 고친 줄'))
  await button('특징 추출').click()
  await eyes.fill('짙은 홍채\n좌우 대칭')
  await button('일관성 가이드').click()
  expect(await fixed.inputValue()).toContain('짙은 홍채\n좌우 대칭')
  await button('특징 추출').click()
  await dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ }).uncheck()
  await button('일관성 가이드').click()
  expect(await fixed.inputValue()).toBe(draft.split('\n')[0] + '\n직접 고친 줄\n직접 쓴 특징')
})

test('특징의 첫 줄을 직접 고쳐도 다음 줄은 그 항목에서만 해제한다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p)
  await dialog.getByText('관찰 내용과 근거 사진 검토').click()
  await dialog.getByRole('textbox', { name: /두상/ }).fill('둥근 이마\n왼쪽이 높음')
  const eyes = dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ })
  await eyes.check()
  await dialog.getByRole('textbox', { name: /추정 제안 · 눈매/ }).fill('짙은 홍채\n왼쪽이 높음')
  await button('프로필 저장 및 가이드 맞춤 설정').click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  const manual = (await fixed.inputValue()).replace('짙은 홍채', '연한 홍채')
  await fixed.fill(manual)
  await button('특징 추출').click()
  await eyes.uncheck()
  await button('일관성 가이드').click()
  expect(await fixed.inputValue()).toBe(manual.slice(0, manual.lastIndexOf('\n')))
})

test('같은 분석에서 맞춤 설정을 다시 열면 초안과 저장 상태를 유지하고 고른 각도를 적용한다', async ({
  ui: p,
}) => {
  const { dialog, button } = await analyze(p)
  const customize = button('프로필 저장 및 가이드 맞춤 설정')
  await customize.click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  await fixed.fill((await fixed.inputValue()) + '\n직접 쓴 특징')
  const name = dialog.getByLabel('프로필 이름')
  await name.fill('내 인물')
  await button('같은 인물로 새 장면').click()
  const scene = dialog.getByLabel('새 장면 설명')
  await scene.fill('해변에서 산책')
  await button('특징 추출').click()
  await dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ }).check()
  await button('전신 · 3').click()
  await customize.click()
  expect(await fixed.inputValue()).toMatch(/둥근 이마\n직접 쓴 특징\n.*짙은 홍채/)
  await expect(name).toHaveValue('내 인물')
  await expect(scene).toHaveValue('해변에서 산책')
  await button('가이드 제작').click()
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(3)
  await button('새 프로필 저장').click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  await button('특징 추출').click()
  await button('얼굴 · 5').click()
  await customize.click()
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(5)
  await expect(dialog).toContainText('프로필을 저장했습니다')
  expect(calls).toHaveLength(1)
})

test('고정 문장에서 직접 고친 줄은 다른 추정을 변경해도 보존하고 프로필을 적용하면 분석과 분리한다', async ({
  ui: p,
}) => {
  const { dialog, button } = await analyze(p)
  await button('프로필 저장 및 가이드 맞춤 설정').click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  await fixed.fill('직접 고친 이마')
  await button('특징 추출').click()
  const eyes = dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ })
  await eyes.check()
  await button('일관성 가이드').click()
  const profile = await fixed.inputValue()
  expect(profile).toMatch(/^직접 고친 이마\n.*짙은 홍채$/)
  await dialog.getByLabel('프로필 이름').fill('다시 적용할 인물')
  await button('새 프로필 저장').click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  await button('프로필').click()
  await button('프로필 적용').click()
  await button('특징 추출').click()
  await eyes.uncheck()
  await button('일관성 가이드').click()
  await expect(fixed).toHaveValue(profile)
  expect(calls).toHaveLength(1)
})

test('사진과 응답이 같은 두 분석에서도 초안에 연결한 결과의 수정만 반영한다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p)
  const { workspace, save } = await workspaceDraft(p)
  const graph = workspace.canvases[0]
  const first = graph.nodes.find((node) => node.data.character === 'reference')!
  const second = { ...first, id: 'second-analysis' }
  graph.nodes.push(second)
  for (const edge of graph.edges.filter((edge) => edge.target === first.id))
    graph.edges.push({ ...edge, id: 'second-' + edge.id, target: second.id })
  await save()
  await p.reload()
  await p.locator('.character-btn').click()
  await button('특징 추출').click()
  await button('결과 1 · 원본 2장').click()
  const eyes = dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ })
  await eyes.check()
  await button('프로필 저장 및 가이드 맞춤 설정').click()
  const fixed = dialog.getByLabel('고정 프롬프트')
  const draft = await fixed.inputValue()
  await button('특징 추출').click()
  await button('사진 다시 선택').click()
  await button('결과 2 · 원본 2장').click()
  await dialog.getByRole('checkbox', { name: /추정 제안 · 허벅지/ }).check()
  await button('일관성 가이드').click()
  await expect(fixed).toHaveValue(draft)
  await button('특징 추출').click()
  await button('사진 다시 선택').click()
  await button('결과 1 · 원본 2장').click()
  await expect(eyes).toBeChecked()
  await eyes.uncheck()
  await button('일관성 가이드').click()
  await expect(fixed).toHaveValue(draft.split('\n')[0])
  expect(calls).toHaveLength(1)
})

test('프로필 저장 중 추정 선택을 바꾸면 새 초안에 이전 저장 완료를 표시하지 않는다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p)
  const eyes = dialog.getByRole('checkbox', { name: /추정 제안 · 눈매/ })
  await eyes.check()
  await button('프로필 저장 및 가이드 맞춤 설정').click()
  const name = dialog.getByLabel('프로필 이름')
  await name.fill('처음 선택')
  await saved(p)
  let resume!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  await p.route('**/api/workspace', async (route) => {
    if (route.request().method() === 'PUT') await gate
    await route.continue()
  })
  const started = p.waitForRequest((r) => r.url().endsWith('/api/workspace') && r.method() === 'PUT')
  await button('새 프로필 저장').click()
  await started
  try {
    await button('특징 추출').click()
    await eyes.uncheck()
    await button('일관성 가이드').click()
  } finally {
    resume()
  }
  await saved(p)
  await expect(dialog).not.toContainText('프로필을 저장했습니다')
  await expect(dialog.getByLabel('고정 프롬프트')).not.toHaveValue(/짙은 홍채/)
  await name.fill('바꾼 선택')
  await button('새 프로필 저장').click()
  await expect(dialog).toContainText('‘바꾼 선택’ 프로필을 저장했습니다')
  const { workspace } = await workspaceDraft(p)
  expect(workspace.profiles).toMatchObject([
    { name: '처음 선택', appearance: expect.stringContaining('짙은 홍채') },
    { name: '바꾼 선택', appearance: expect.not.stringContaining('짙은 홍채') },
  ])
})

test('해석할 수 없는 응답과 순서가 바뀐 원본은 재분석을 안내하고 가이드에 넣지 않는다', async ({ ui: p }) => {
  const { dialog, button } = await analyze(p)
  const { workspace, save } = await workspaceDraft(p)
  const graph = workspace.canvases[0]
  const analyzer = graph.nodes.find((node) => node.data.character === 'reference')!
  analyzer.data.resultText = 'malformed untrusted response'
  await save()
  await p.reload()
  const review = p.locator('.nl-analyze').getByRole('button', { name: '추출한 특징 검토' })
  await review.click()
  await expect(dialog.getByRole('alert')).toContainText('다시 생성')
  await expect(dialog).not.toContainText('malformed')
  await expect(button('이미지 가이드 추가')).toHaveCount(0)
  const next = await workspaceDraft(p)
  const canvas = next.workspace.canvases[0]
  canvas.nodes.find((node) => node.id === analyzer.id)!.data.resultText = result
  canvas.edges.reverse()
  await next.save()
  await p.reload()
  await review.click()
  await expect(dialog.getByRole('alert')).toContainText('다시 분석')
  await expect(button('이미지 가이드 추가')).toHaveCount(0)
  await expect(dialog.locator('.reference-result')).toHaveCount(0)
  expect(calls).toHaveLength(1)
})
