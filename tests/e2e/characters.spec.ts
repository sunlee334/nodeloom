import { expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { SubscriptionRequest } from '../../shared/chatgpt'
import type { Workspace } from '../../shared/model'
import { requestPreview } from '../../shared/graph/engine'
import { saved, test, workspaceDraft } from './fixture'

const calls: SubscriptionRequest[] = []
test.use({
  subscription: {
    catalog: async () => ({
      models: [
        { id: 'test', label: 'Test', efforts: ['low'], defaultEffort: 'low', isDefault: true, vision: true },
      ],
    }),
    generate: async (request) => {
      calls.push(request)
      return { images: Array(request.count).fill(await readFile('public/examples/ridge.webp', 'base64')) }
    },
  },
})

async function read(p: Page) {
  await saved(p)
  const res = await p.request.get(new URL('/api/workspace', p.url()).href)
  const w: Workspace = await res.json()
  return { canvas: w.canvases.find((c) => c.id === w.active)!, profiles: w.profiles }
}

test('여러 원본으로 후보를 만든 뒤 한 결과만 저장하고 다른 인물로 바꿔도 기존 외형은 섞이지 않는다', async ({
  ui: p,
}) => {
  calls.length = 0
  await p.locator('.brand').click()
  await p.getByText('새 캔버스', { exact: true }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('test-character')
  await p.getByText('만들기', { exact: true }).click()
  const dialog = p.getByRole('dialog')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  const open = () => p.locator('.character-btn').click()
  const submit = button('노드 추가')
  const gen = p.locator('.nl-generate')
  const run = async () => {
    await gen.last().getByRole('button', { name: '이미지 생성', exact: true }).click()
    await button('실행').click()
    await expect(gen.last().locator('.nl-preview img')).toBeVisible()
  }
  await p.getByRole('button', { name: '인물 생성 · 변경' }).click()
  await expect(submit).toBeDisabled()
  await dialog
    .locator('input[type=file]')
    .setInputFiles(['public/examples/model.webp', 'public/examples/glacier.webp'])
  await button('glacier').click()
  await button('model').click()
  await dialog.getByLabel('사진 1 세부 지시').fill('앞머리의 결')
  await dialog.getByLabel('사진 2 세부 지시').fill('얼굴형')
  await dialog.getByLabel('인물 설명').fill('후보에서만 쓸 문구')
  await button('2').click()
  await submit.click()
  await expect(gen).toHaveCount(1)
  await expect(gen.getByTitle('상세 설정', { exact: true })).toBeVisible()
  expect(calls).toHaveLength(0)
  await run()
  expect(calls[0].images).toHaveLength(2)
  expect(calls[0].prompt).toContain('앞머리의 결')
  expect(calls[0].prompt).not.toMatch(/얼굴 기준은|glacier/)
  const first = await read(p)
  const ids = first.canvas.nodes.filter((n) => n.data.kind === 'image').map((n) => n.data.assetId)
  const candidates = first.canvas.nodes.find((n) => n.data.kind === 'generate')!.data.batch!
  expect(candidates).toHaveLength(2)
  await open()
  await button('일관성 가이드').click()
  await dialog
    .locator('button.character-tile')
    .filter({ has: p.locator('img[src*="' + candidates[1] + '"]') })
    .click()
  await dialog.getByLabel('고정 프롬프트').fill('기준에서만 쓸 특징')
  await dialog.getByLabel('프로필 이름').fill('테스트 프로필')
  await button('새 프로필 저장').click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(6)
  await button('전체 해제').click()
  await expect(submit).toBeDisabled()
  await dialog.getByLabel('가이드 검색').fill('J10')
  await dialog.getByRole('checkbox', { name: /J10\b/ }).check()
  await submit.click()
  await expect(gen).toHaveCount(2)
  expect(calls).toHaveLength(1)
  const { canvas, profiles } = await read(p)
  expect(profiles).toMatchObject([
    { name: '테스트 프로필', assetIds: [candidates[1]], appearance: '기준에서만 쓸 특징' },
  ])
  const body = canvas.nodes.filter((n) => n.data.kind === 'generate').at(-1)!
  expect(body.data.character).toBe('guide')
  expect(body.data.title).toMatch(/^J10/)
  const guide = requestPreview(canvas, body.id)
  expect(guide.images).toEqual([candidates[1]])
  expect(guide.text).toContain('기준에서만 쓸 특징')
  expect(guide.text).toContain('종아리')
  expect(guide.text).not.toMatch(/후보에서만|앞머리의 결/)
  await p.reload()
  await open()
  await button('일관성 가이드').click()
  await button('프로필').click()
  await button('프로필 적용').click()
  await expect(dialog.getByLabel('고정 프롬프트')).toHaveValue('기준에서만 쓸 특징')
  await expect(dialog.locator('.character-approved img')).toHaveCount(1)
  await expect(dialog.locator('.character-approved img')).toHaveAttribute('src', new RegExp(candidates[1]))
  await dialog.getByLabel('프로필 이름').fill('테스트 프로필')
  await expect(button('새 프로필 저장')).toBeDisabled()
  await button('인물 변경').click()
  await expect(dialog.getByLabel('변경 지시')).toHaveValue('')
  await button('프로필').click()
  await dialog.locator('.character-profile-photos button').click()
  await expect(dialog.locator('.character-profile-photos button')).toBeDisabled()
  await button('캔버스').click()
  await button('model').click()
  await expect(submit).toBeDisabled()
  await dialog.getByLabel('변경 지시').fill('새 사진의 얼굴과 체형을 사용')
  await submit.click()
  await expect(gen).toHaveCount(3)
  const changed = await read(p)
  expect(changed.profiles).toEqual(profiles)
  const last = changed.canvas.nodes.filter((n) => n.data.kind === 'generate').at(-1)!
  expect(last.data.character).toBe('change')
  expect(last.data.ratio).toBe('1:1')
  const preview = requestPreview(changed.canvas, last.id)
  expect(preview.images).toEqual([candidates[1], ids[1]])
  expect(preview.text).toContain('새 사진의 얼굴과 체형을 사용')
  expect(preview.text).not.toMatch(/후보에서만|기준에서만|테스트 프로필|얼굴 기준은/)
  await run()
  expect(calls).toHaveLength(2)
  expect(calls[1].images).toHaveLength(2)
  expect(calls[1].prompt).toContain('새 사진의 얼굴과 체형을 사용')
  expect((await read(p)).profiles).toEqual(profiles)
})

test('인물 생성 안내에서 주제를 살펴보고 선택한 가이드만 같은 인물의 노드로 추가한다', async ({ ui: p }) => {
  calls.length = 0
  const { dialog, button, prompt, add } = studio(p)
  const { canvas: initial } = await read(p)
  const id = initial.nodes.find((n) => n.data.kind === 'image' && n.data.title === '모델')!.data.assetId
  await p.locator('.character-btn').click()
  await expect(dialog.getByText('인물 생성 가이드', { exact: true })).toBeVisible()
  await button('일관성 가이드').click()
  await button('모델').click()
  await prompt.fill('오른쪽 눈썹 끝의 흉터를 유지한다.')
  await button('선택만 보기').click()
  const search = dialog.getByLabel('가이드 검색')
  await search.fill('F00')
  const group = dialog.getByLabel('가이드 분류')
  await group.selectOption({ label: '20 · 팔과 손' })
  await expect(search).toHaveValue('')
  const checks = dialog.getByRole('checkbox')
  const checked = dialog.getByRole('checkbox', { checked: true })
  await expect(checks).toHaveCount(6)
  await expect(checked).toHaveCount(0)
  await expect(dialog).toContainText('선택한 항목 중 6개가 이 목록에 보이지 않습니다.')
  await expect(dialog).toContainText('실행 시 요청 6회')
  await button('이 주제만 선택').click()
  await expect(checked).toHaveCount(6)
  await expect(dialog).not.toContainText('이 목록에 보이지 않습니다.')
  await dialog.getByRole('checkbox', { name: /K04/ }).uncheck()
  await dialog.getByRole('checkbox', { name: /K04/ }).check()
  await dialog.getByRole('checkbox', { name: /J09\b/ }).uncheck()
  await expect(checks).toHaveCount(6)
  await expect(dialog).toContainText('실행 시 요청 5회')
  await button('선택만 보기').click()
  await expect(checks).toHaveCount(5)
  await add.click()
  await expect(dialog).toHaveCount(0)
  const { canvas } = await read(p)
  const guides = canvas.nodes.filter((n) => n.data.character === 'guide')
  expect(guides.map((n) => n.data.title.split(' ')[0])).toEqual(['K04', 'K10', 'J06', 'J08', 'J09C'])
  for (const node of guides) {
    const input = requestPreview(canvas, node.id)
    expect(input.images).toEqual([id])
    expect(input.text).toContain('오른쪽 눈썹 끝의 흉터를 유지한다.')
    expect(node.data.ratio).toBe(node.data.title.startsWith('K04') ? '2:3' : '3:2')
  }
  expect(calls).toHaveLength(0)
})

test('캐릭터 화면에서 영어로 라이브러리 사진을 선택하고 모드별 지시와 사진을 분리한다', async ({ ui: p }) => {
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await p.setViewportSize({ width: 390, height: 780 })
  await p.getByRole('button', { name: 'Character studio', exact: true }).click()
  const dialog = p.getByRole('dialog', { name: 'Character studio' })
  const action = (name: string) => dialog.getByRole('button', { name, exact: true })
  await action('Library').click()
  await dialog.getByLabel('Search library').fill('모델')
  await action('모델').click()
  await dialog.getByLabel('Photo 1 details').fill('Only this reference')
  await action('Change character').click()
  await action('모델').click()
  await expect(action('모델')).toBeDisabled()
  await action('Canvas').click()
  await action('알파인 룩 01').click()
  await dialog.getByLabel('Change instructions').fill('Only this edit')
  await action('Source photo').click()
  await action('알파인 룩 02').click()
  await expect(dialog.getByLabel('Change instructions')).toHaveValue('')
  await expect(action('Add nodes')).toBeDisabled()
  await action('Create character').click()
  await expect(dialog.getByLabel('Photo 1 details')).toHaveValue('Only this reference')
  await action('Consistency guides').click()
  await expect(dialog.getByLabel('Fixed prompt')).toHaveValue('')
  await expect(action('Add nodes')).toBeDisabled()
  await action('J body details').click()
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(12)
  await action('Selected only').click()
  await expect(dialog.getByRole('checkbox')).toHaveCount(12)
  await dialog.getByRole('checkbox', { name: /J05/ }).click()
  await expect(dialog.getByRole('checkbox', { name: /J05/ })).toHaveCount(0)
  await expect(dialog.getByRole('checkbox')).toHaveCount(11)
  await action('Clear all').click()
  await expect(dialog.getByRole('checkbox')).toHaveCount(167)
  await dialog.getByLabel('Guide group').selectOption({ label: '20 · Arms and hands' })
  await action('Select only this topic').click()
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(6)
  await expect(dialog.getByRole('checkbox', { name: /K10/ })).toBeChecked()
  expect(await dialog.locator('.dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
})

test('일부 사진이 실패해도 성공한 사진을 남기고 닫힌 창의 다음 업로드는 중단한다', async ({ ui: p }) => {
  const open = () => p.locator('.character-btn').click()
  const dialog = p.getByRole('dialog')
  const upload = dialog.locator('input[type=file]')
  await open()
  await p.route('**/api/assets', (r) => r.fulfill({ status: 400, json: { error: 'invalid image' } }), {
    times: 1,
  })
  await upload.setInputFiles(['public/examples/glacier.webp', 'public/examples/ridge.webp'])
  await expect(dialog.getByRole('alert')).toContainText('glacier.webp')
  await expect(dialog.getByRole('button', { name: 'ridge', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await expect(dialog.getByRole('button', { name: '노드 추가' })).toBeDisabled()

  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let requests = 0
  await p.route('**/api/assets', async (r) => {
    if (r.request().method() !== 'POST') return r.continue()
    requests++
    await gate
    await r.fulfill({ status: 400, json: { error: 'late reply' } })
  })
  await upload.setInputFiles(['public/examples/model.webp', 'public/examples/glacier.webp'])
  await expect.poll(() => requests).toBe(1)
  await p.keyboard.press('Escape')
  await open()
  await expect(dialog.getByRole('button', { name: '사진 가져오기' })).toBeEnabled()
  const reply = p.waitForResponse('**/api/assets')
  release()
  await (await reply).finished()
  await dialog.getByRole('button', { name: '모델', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  expect(requests).toBe(1)
})

function studio(p: Page) {
  const dialog = p.getByRole('dialog')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  const open = async (mode: string) => {
    await p.locator('.character-btn').click()
    await button(mode).click()
  }
  const prompt = dialog.getByLabel('고정 프롬프트')
  const name = dialog.getByLabel('프로필 이름')
  const add = button('노드 추가')
  const save = button('새 프로필 저장')
  const draft = async () => {
    await open('일관성 가이드')
    await button('모델').click()
    await prompt.fill('첫 인물의 특징')
    await name.fill('인물 A')
  }
  return { dialog, button, open, draft, prompt, name, add, save }
}

test('기준 사진을 전부 교체하면 이전 프로필의 문장이 새 저장과 생성에 남지 않는다', async ({ ui: p }) => {
  const { dialog, button, open, draft, prompt, name, add, save } = studio(p)
  await draft()
  await save.click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  await p.keyboard.press('Escape')
  await open('일관성 가이드')
  await button('프로필').click()
  await button('프로필 적용').click()
  await button('캔버스').click()
  await button('알파인 룩 01').click()
  await expect(prompt).toHaveValue('첫 인물의 특징')
  await dialog.getByLabel('확정 사진 1 제거').click()
  expect(await prompt.inputValue()).toBe('')
  await name.fill('인물 B')
  await save.click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  await add.click()
  await expect(p.locator('.nl-generate')).toHaveCount(7)
  const { profiles, canvas } = await read(p)
  expect(profiles?.map((a) => a.appearance)).toEqual(['첫 인물의 특징', ''])
  const result = canvas.nodes.filter((n) => n.data.kind === 'generate').at(-1)!
  const q = requestPreview(canvas, result.id)
  expect(q.images).toEqual(profiles![1].assetIds)
  expect(q.text).not.toContain('첫 인물의 특징')
})

test('방금 저장하거나 적용한 프로필의 사진을 교체할 때 새로 쓴 문장만 남긴다', async ({ ui: p }) => {
  const { dialog, button, draft, prompt, save } = studio(p)
  await draft()
  await prompt.fill('갈색')
  await save.click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  await button('알파인 룩 01').click()
  await dialog.getByLabel('확정 사진 1 제거').click()
  expect(await prompt.inputValue()).toBe('')

  await button('프로필').click()
  await button('프로필 적용').click()
  await prompt.fill('갈색\n새로 쓴 문장')
  await button('캔버스').click()
  await button('알파인 룩 01').click()
  await dialog.getByLabel('확정 사진 1 제거').click()
  expect(await prompt.inputValue()).toBe('새로 쓴 문장')

  await button('프로필').click()
  await button('프로필 적용').click()
  await prompt.fill('밝은 갈색 머리와 검은 눈')
  await button('캔버스').click()
  await button('알파인 룩 01').click()
  await dialog.getByLabel('확정 사진 1 제거').click()
  expect(await prompt.inputValue()).toBe('밝은 갈색 머리와 검은 눈')

  await button('프로필').click()
  await button('프로필 적용').click()
  await dialog.getByLabel('확정 사진 1 제거').click()
  await button('캔버스').click()
  await button('알파인 룩 01').click()
  expect(await prompt.inputValue()).toBe('')
})

test('재업로드한 생성 사진을 변경 원본과 동시에 참조할 수 없다', async ({ ui: p }) => {
  const { button, dialog, open, add } = studio(p)
  await p.locator('.nl-generate').getByRole('button', { name: '이미지 생성', exact: true }).click()
  await button('실행').click()
  await expect(p.locator('.nl-generate .nl-preview img')).toBeVisible()
  await open('인물 변경')
  await button('시안 1').click()
  await dialog.locator('input[type=file]').setInputFiles('public/examples/ridge.webp')
  await button('ridge').click()
  await dialog.getByLabel('변경 지시').fill('외형 교체')
  await expect(dialog).toContainText('서로 다른 사진')
  await expect(add).toBeDisabled()
  await button('ridge').click()
  await button('모델').click()
  await expect(add).toBeEnabled()
})

test('프로필 저장 충돌을 완료로 알리지 않고 입력과 이전 서버 문서를 남긴다', async ({ ui: p }) => {
  const { dialog, draft, save, prompt, name } = studio(p)
  await draft()
  const other = await workspaceDraft(p)
  other.workspace.canvases[0].name = '다른 탭'
  await other.save()
  await save.click()
  await expect(p.locator('.saved')).toHaveText('저장 충돌')
  await expect(dialog).not.toContainText('프로필을 저장했습니다')
  await expect(dialog.getByRole('alert')).toContainText('다른 창')
  await expect(name).toHaveValue('인물 A')
  await expect(prompt).toHaveValue('첫 인물의 특징')
  const response = await p.request.get(new URL('/api/workspace', p.url()).href)
  const w = await response.json()
  expect(w.canvases[0].name).toBe('다른 탭')
  expect(w.profiles ?? []).toHaveLength(0)
})

test('저장 응답이 오기 전 성공을 표시하지 않고 일시적 실패 후 프로필 하나만 저장한다', async ({ ui: p }) => {
  const { dialog, button, draft, save, name, prompt } = studio(p)
  await draft()
  await saved(p)
  let resume!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  await p.route(
    '**/api/workspace',
    async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      await gate
      await route.fulfill({ status: 503, json: { error: '잠시 후 다시 시도하세요.' } })
    },
    { times: 1 },
  )
  const started = p.waitForRequest((r) => r.url().endsWith('/api/workspace') && r.method() === 'PUT')
  await save.click()
  await started
  try {
    expect(await dialog.getByText(/프로필을 저장했습니다/).count()).toBe(0)
    await expect(save).toBeDisabled()
  } finally {
    resume()
  }
  await expect(dialog.getByRole('alert')).toContainText('잠시 후')
  await expect(name).toHaveValue('인물 A')
  await prompt.fill('다시 확인한 특징')
  await name.fill('최종 인물')
  await button('저장 다시 시도').click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  expect((await read(p)).profiles).toMatchObject([{ name: '최종 인물', appearance: '다시 확인한 특징' }])
})

test('다른 캔버스의 가로 원본을 프로필과 라이브러리에서 불러와도 같은 비율을 유지한다', async ({ ui: p }) => {
  const { dialog, button, open, name, save, add } = studio(p)
  await open('일관성 가이드')
  const buffer = await sharp('public/examples/model.webp').resize(480, 320).png().toBuffer()
  await dialog.locator('input[type=file]').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer })
  await button('wide').click()
  await name.fill('가로 사진')
  await save.click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  await p.keyboard.press('Escape')
  await saved(p)
  await p.locator('.brand').click()
  await p.getByText('새 캔버스', { exact: true }).click()
  await p.getByPlaceholder('새 캔버스 이름').fill('다른 캔버스')
  await p.getByText('만들기', { exact: true }).click()
  await expect(p.locator('.nl-generate')).toHaveCount(0)
  await saved(p)
  await p.reload()
  for (const source of ['프로필', '라이브러리']) {
    await open('인물 변경')
    await button(source).click()
    if (source === '프로필') {
      await dialog.locator('.character-profile-photos button').click()
      await button('라이브러리').click()
    } else {
      await dialog.getByLabel('라이브러리 검색').fill('wide')
      await button('wide').click()
    }
    await dialog.getByLabel('라이브러리 검색').fill('알프스')
    await button('알프스').click()
    await dialog.getByLabel('변경 지시').fill('외형만 교체')
    await add.click()
    await expect(dialog).toHaveCount(0)
    const { canvas } = await read(p)
    expect(canvas.nodes.filter((n) => n.data.kind === 'generate').at(-1)?.data.ratio).toBe('3:2')
  }
})

test('이전 선택의 응답을 무시하고 사진 확인이 끝나야 저장과 노드 추가를 허용한다', async ({ ui: p }) => {
  const { open, button, dialog, name, add, save } = studio(p)
  await open('일관성 가이드')
  await name.fill('새 인물')
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let requests = 0
  let released = false
  await p.route('**/api/assets/character', async (route) => {
    requests++
    if (requests === 1) {
      await gate
      await route.fulfill({ status: 404, json: { error: '이전 선택 오류' } })
      released = true
    } else if (requests === 2) {
      const photos = await (await route.fetch()).json()
      await route.fulfill({ json: photos.reverse() })
    } else {
      await route.continue()
    }
  })
  await button('모델').click()
  await expect.poll(() => requests).toBe(1)
  try {
    await expect(add).toBeDisabled()
    await expect(save).toBeDisabled()
    await button('알파인 룩 01').click()
    await expect(dialog).toContainText('사진 정보를 확인할 수 없습니다')
    await expect(add).toBeDisabled()
    await expect(save).toBeDisabled()
    await button('사진 다시 확인').click()
    await expect(add).toBeEnabled()
  } finally {
    release()
  }
  await expect.poll(() => released).toBe(true)
  await expect(save).toBeEnabled()
  await expect(dialog).not.toContainText('이전 선택 오류')
  await save.click()
  await expect(dialog).toContainText('프로필을 저장했습니다')
  const { profiles } = await read(p)
  expect(profiles?.[0].assetIds).toHaveLength(2)
})
