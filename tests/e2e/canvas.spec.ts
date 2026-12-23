import { expect, type Page } from '@playwright/test'
import { test, saved, workspaceDraft } from './fixture'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'

async function connect(p: Page, from: string, kind: string) {
  const box = await p
    .locator('.nl-' + from + ' .source')
    .last()
    .boundingBox()
  if (!box) throw Error('포트 없음')
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(Math.min(1420, x + 110), y, { steps: 12 })
  await p.mouse.up()
  await p.locator('.pop button').filter({ hasText: kind }).first().click()
  await p.locator('.tools-right button[title="화면 맞춤"]').click()
  await p.waitForTimeout(380)
}
test('새 예제에서 참조와 생성 노드가 보이고 API 키 안내와 선택 복구가 동작한다', async ({ ui: p }) => {
  await expect(p.locator('.react-flow__edge')).toHaveCount(3)
  for (const n of await p.locator('.react-flow__node').all()) {
    const r = await n.boundingBox()
    expect(r!.x).toBeGreaterThan(0)
    expect(r!.y).toBeGreaterThan(60)
    expect(r!.y + r!.height).toBeLessThan(830)
  }
  await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
  await expect(p.getByText('API 키 필요')).toBeVisible()
  await p.keyboard.press('Escape')
  await p.getByLabel('시안 2').click()
  await saved(p)
  await p.reload()
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
  await p.getByText('꺼내기', { exact: true }).click()
  await expect(p.locator('.nl-image')).toHaveCount(3)
  await p.keyboard.press('Meta+z')
  await expect(p.locator('.nl-image')).toHaveCount(2)
  await p.keyboard.press('Meta+Shift+z')
  await expect(p.locator('.nl-image')).toHaveCount(3)
})
test('이미지 역할이 인물이어도 목록 전체에서 다른 역할을 골라 저장할 수 있다', async ({ ui: p }) => {
  const roles = p.getByRole('combobox', { name: '이미지 역할' })
  const model = roles.first()
  await expect(model).toHaveValue('인물')
  await model.click()
  const list = p.getByRole('listbox')
  await expect(list.getByRole('option')).toHaveText(['인물', '제품', '의상', '배경', '포즈', '화풍', '구도', '사물'])
  await list.getByRole('option', { name: '포즈' }).click()
  await expect(list).toBeHidden()
  await expect(model).toHaveValue('포즈')
  await saved(p)
  await p.reload()
  await expect(model).toHaveValue('포즈')
  await expect(roles.nth(1)).toHaveValue('배경')
})
test('이미지 노드 상단이 화면 밖에 있어도 화살표로 목록을 열어 의상을 고를 수 있다', async ({ ui: p }) => {
  await p.mouse.move(400, 630)
  await p.mouse.down({ button: 'middle' })
  await p.mouse.move(400, 370, { steps: 8 })
  await p.mouse.up({ button: 'middle' })
  await p.getByRole('button', { name: '역할 목록' }).first().click()
  const list = p.getByRole('listbox')
  await expect(list).toBeInViewport({ ratio: 0.99 })
  await list.getByRole('option', { name: '의상' }).click()
  await expect(p.getByRole('combobox', { name: '이미지 역할' }).first()).toHaveValue('의상')
})
test('이미지 역할을 직접 입력하고 목록을 취소하거나 키보드로 선택할 수 있다', async ({ ui: p }) => {
  const role = p.getByRole('combobox', { name: '이미지 역할' }).first()
  await role.fill('조명')
  await role.click()
  await role.press('ArrowDown')
  await role.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(p.getByRole('listbox')).toBeVisible()
  await role.press('Escape')
  await expect(p.getByRole('listbox')).toBeHidden()
  await expect(role).toHaveValue('조명')
  await role.clear()
  await expect(role).toHaveValue('')
  await role.press('ArrowDown')
  await role.press('Enter')
  await expect(role).toHaveValue('인물')
})
test('캔버스 미리보기에 가로와 세로 이미지가 잘리지 않고 표시된다', async ({ ui: p }) => {
  const node = p.locator('.nl-image').first()
  for (const [width, height] of [
    [960, 540],
    [540, 960],
  ]) {
    const name = `${width}x${height}`
    const buffer = await sharp({ create: { width, height, channels: 3, background: 'blue' } })
      .png()
      .toBuffer()
    await node
      .getByLabel('이미지 업로드')
      .setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer })
    await expect(node.getByRole('img', { name })).toHaveCSS('object-fit', 'contain')
  }
  await expect(p.locator('.nl-generate .nl-preview img')).toHaveCSS('object-fit', 'contain')
})
test('포트에서 확대 및 Output 연결, 로컬 2배 실행과 실제 원본 다운로드', async ({ ui: p }) => {
  await connect(p, 'generate', 'Upscaler')
  await expect(p.locator('.nl-upscale')).toHaveCount(1)
  await p.getByText('확대하기', { exact: true }).click()
  await expect(p.locator('.nl-upscale .nl-dim')).toHaveText('1250 × 1250', { timeout: 14000 })
  await connect(p, 'upscale', 'Output')
  const downloadable = p.waitForEvent('download')
  await p.getByText('원본 다운로드').click()
  const file = await downloadable
  const meta = await sharp(await file.path()).metadata()
  expect([meta.width, meta.height]).toEqual([1250, 1250])
  await saved(p)
  await p.reload()
  await expect(p.getByText('원본 다운로드')).toBeVisible()
})
test('이미지를 멘션하면 연결되고 이름 변경과 연결 해제를 반영한다', async ({ ui: p }) => {
  const input = p.getByRole('textbox', { name: '장면 설명' })
  await input.click()
  await p.keyboard.insertText('@')
  await p.getByRole('option').filter({ hasText: '모델' }).click()
  await expect(p.locator('.react-flow__edge')).toHaveCount(4)
  await p.locator('.nl-title').filter({ hasText: '모델' }).dblclick()
  await p.getByLabel('노드 이름').fill('해린')
  await p.keyboard.press('Enter')
  await expect(input).toContainText('@해린')
  await p.getByLabel('Image Generator 상세 설정').click()
  await p.getByTitle('연결 해제').last().click()
  await expect(input.locator('.nl-disconnected')).toHaveCount(1)
})
test('비교 모드와 전체 화면 전환, 후보 선택', async ({ ui: p }) => {
  await p.getByRole('button', { name: 'All', exact: true }).click()
  await connect(p, 'generate', 'Compare')
  await expect(p.locator('.nl-compare .nl-view')).toHaveCount(2)
  await p.getByLabel('슬라이더').click()
  await expect(p.getByLabel('이미지 경계')).toBeVisible()
  await p.getByLabel('격자').click()
  await p.locator('.nl-compare-tools [aria-label="전체 화면"]').click()
  await p.getByRole('dialog').getByLabel('확대', { exact: true }).click()
  await expect(p.locator('.nl-full output')).toHaveText('125%')
  await p.locator('.nl-full .nl-pick').nth(1).click()
  await p.getByLabel('전체 화면 닫기').click()
  await expect(p.locator('.nl-pick').nth(1)).toHaveAttribute('aria-pressed', 'true')
})
test('템플릿과 새 캔버스, 태그 검색, PNG 업로드와 복구', async ({ ui: p }) => {
  await p.getByTitle('템플릿 저장').click()
  await p.getByPlaceholder('템플릿 이름').fill('인물 화보')
  await p.getByRole('button', { name: '저장', exact: true }).click()
  await p.locator('.brand').click()
  const dialog = p.getByRole('dialog', { name: '캔버스 관리' })
  await dialog.getByRole('button', { name: '새 캔버스' }).click()
  const name = dialog.getByRole('textbox')
  await expect(name).toHaveAccessibleName('캔버스 이름')
  await expect(name).toBeFocused()
  await name.fill('   ')
  await expect(dialog.getByRole('button', { name: '만들기' })).toBeDisabled()
  await name.fill('  캔버스 2  ')
  await name.press('Enter')
  await expect(p.locator('.crumb')).toHaveText('캔버스 2')
  await expect(p.locator('.react-flow__node')).toHaveCount(0)
  await p.locator('.brand').click()
  await p.getByText('인물 화보', { exact: false }).click()
  await expect(p.locator('.react-flow__node')).toHaveCount(4)
  await expect(p.locator('.nl-generate .nl-preview')).toHaveCount(0)
  await expect(p.locator('.nl-disconnected')).toHaveCount(0)
  await p.locator('.library-btn').click()
  await p.locator('.assets .photo').first().click()
  await p.getByPlaceholder('태그, 쉼표로 구분').fill('테스트, 화보')
  await p.getByRole('button', { name: '저장', exact: true }).click()
  await expect(p.getByText('분류 저장 완료')).toBeVisible()
  await p.locator('.search input').fill('화보')
  await expect(p.locator('.assets .photo')).toHaveCount(1)
  const buffer = await sharp(await readFile('public/examples/ridge.webp'))
    .png()
    .toBuffer()
  await p.locator('.upload input').setInputFiles({ name: '새로운 사진.png', mimeType: 'image/png', buffer })
  await expect(p.locator('.nl-image')).toHaveCount(3)
  await saved(p)
  await p.reload()
  await expect(p.getByText('캔버스 2')).toBeVisible()
  await expect(p.locator('.nl-image')).toHaveCount(3)
})

test('Select 대기와 중단, 이어서 실행 및 All 재사용 시 외부 요청이 없다', async ({ ui: p }) => {
  let jobs = 0
  p.on('request', (r) => {
    if (r.url().endsWith('/api/job')) jobs++
  })
  await p.getByRole('button', { name: 'Select', exact: true }).click()
  await p.getByRole('button', { name: '전체 실행', exact: true }).click()
  await expect(p.getByText('선택 대기')).toBeVisible()
  await p.getByText('실행 중단').click()
  await expect(p.getByText('선택 대기')).toHaveCount(0)
  await p.getByRole('button', { name: '전체 실행', exact: true }).click()
  await p.getByLabel('시안 2').click()
  await p.getByText('선택한 이미지로 계속').click()
  await expect(p.getByLabel('시안 2')).toHaveAttribute('aria-pressed', 'true')
  await p.getByRole('button', { name: 'All', exact: true }).click()
  await p.getByRole('button', { name: '전체 실행', exact: true }).click()
  await expect(p.getByRole('status').filter({ hasText: '완료' })).toBeVisible()
  expect(jobs).toEqual(0)
})
test('선택한 노드가 없으면 지정한 위치에 빈 그룹을 선택하고 기본 크기로 저장한다', async ({ ui: p }) => {
  await p.mouse.dblclick(90, 380)
  await p.getByPlaceholder('노드 검색').fill('group')
  await p.keyboard.press('Enter')
  const group = p.locator('.nl-group.nl-selected')
  await expect(group).toBeInViewport()
  const box = (await group.boundingBox())!
  expect(Math.abs(box.x - 90)).toBeLessThan(2)
  expect(380).toBeGreaterThan(box.y)
  expect(380).toBeLessThan(box.y + box.height)
  const { workspace } = await workspaceDraft(p)
  const { nodes } = workspace.canvases[0]
  expect(nodes.find((n) => n.data.kind === 'group')?.style).toMatchObject({ width: 440, height: 380 })
  expect(nodes.some((n) => n.parentId)).toBe(false)
})

test('노드 추가와 자동 정렬, 그룹 이동 및 해제, 전체 복제', async ({ ui: p }) => {
  await p.mouse.dblclick(90, 380)
  await p.getByPlaceholder('노드 검색').fill('note')
  await p.keyboard.press('Enter')
  await p.getByLabel('메모', { exact: true }).fill('공통 레퍼런스')
  await p.locator('.toolbar [title="자동 정렬"]').click()
  await p.waitForTimeout(500)
  await p.locator('.nl-note .nl-title').click()
  await p.keyboard.press('Meta+g')
  await expect(p.locator('.nl-group')).toHaveCount(1)
  await p.getByTitle('그룹 해제').click()
  await expect(p.locator('.nl-group')).toHaveCount(0)
  await p.locator('.brand').click()
  await p.getByLabel('캔버스 복제').click()
  await expect(p.getByText('알파인 룩북 복사본')).toBeVisible()
  await expect(p.locator('.nl-disconnected')).toHaveCount(0)
  await expect(p.getByLabel('메모', { exact: true })).toHaveValue('공통 레퍼런스')
})

test('모의 이미지 응답으로 실행 전 비용 안내, Combine 요청, 선택 및 결과 보존을 확인한다', async ({
  ui: p,
}) => {
  const requests: Record<string, unknown>[] = []
  await p.route('**/api/status', async (route) => {
    const original = await (await route.fetch()).json()
    await route.fulfill({ json: { ...original, key: true } })
  })
  await p.route('**/api/job', async (route) => {
    requests.push(route.request().postDataJSON())
    const list = await (await p.request.get(new URL('/api/assets', p.url()).href)).json()
    const assets = requests.length === 1 ? list.slice(0, 2) : list.slice(2, 4)
    await route.fulfill({ json: { assets, cost: 0.05 } })
  })
  await p.reload()
  await p.locator('.nl-generate [title="레퍼런스 추가"]').click()
  await p.locator('.assets .photo').filter({ hasText: '알파인 룩 01' }).dblclick()
  await expect(p.locator('.nl-image')).toHaveCount(3)
  await p.locator('.nl-image [aria-label="이미지 역할"]').last().fill('의상')
  await p.getByLabel('장면 설명').fill('조금 더 어둡게')
  await p.getByText('Select', { exact: true }).click()
  await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
  await expect(p.getByText(/예상 요청 1건/)).toBeVisible()
  expect(requests).toHaveLength(0)
  await p.getByText('실행', { exact: true }).click()
  await expect(p.getByText('선택 대기')).toBeVisible()
  expect(requests).toHaveLength(1)
  expect(requests[0].images).toHaveLength(3)
  expect(requests[0].prompt).toContain('이미지 3 · 의상')
  expect(requests[0].prompt).toContain('@알프스 (이미지 2')
  expect(requests[0].prompt).toContain('조금 더 어둡게')
  await p.getByLabel('시안 2').click()
  await p.getByText('선택한 이미지로 계속').click()
  await expect(p.locator('.nl-gallery button')).toHaveCount(4)
  await saved(p)
  await p.reload()
  await expect(p.locator('.nl-gallery button')).toHaveCount(4)
  const selected = await p.locator('.nl-generate .nl-preview img').getAttribute('src')
  await p.getByText('꺼내기', { exact: true }).click()
  await expect(p.locator('.nl-image')).toHaveCount(4)
  await p.getByLabel('다시 생성', { exact: true }).click()
  await p.getByText('실행', { exact: true }).click()
  await expect(p.getByText('선택 대기')).toBeVisible()
  await p.getByText('선택한 이미지로 계속').click()
  await expect(p.locator('.nl-gallery button')).toHaveCount(6)
  expect(requests).toHaveLength(2)
  await expect(p.locator('.nl-generate .nl-preview img')).not.toHaveAttribute('src', selected!)
  await expect(p.locator('.nl-image .nl-preview img').last()).toHaveAttribute('src', selected!)
})

test('저장 도중 다시 편집하면 순서대로 저장하고 실패한 최신본은 재시도할 수 있다', async ({ ui: p }) => {
  const input = p.getByRole('textbox', { name: '장면 설명' })
  const values: string[] = []
  let release!: () => void
  const firstResponse = new Promise<void>((r) => {
    release = r
  })
  let active = 0,
    maxActive = 0
  await p.route('**/api/workspace', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    const graph = route.request().postDataJSON().canvases[0]
    const changed = graph.nodes.find((n: { data: { kind: string } }) => n.data.kind === 'generate').data.text
    if (!changed) return route.continue()
    active++
    maxActive = Math.max(maxActive, active)
    values.push(changed)
    const order = values.length
    if (order === 1) await firstResponse
    if (order === 2) await route.fulfill({ status: 503, json: { error: '저장 장애 테스트' } })
    else await route.continue()
    active--
  })
  try {
    await input.fill('첫 편집')
    await expect.poll(() => values.length).toBe(1)
    await input.fill('두 번째 편집')
    await p.waitForTimeout(350)
    expect(values).toEqual(['첫 편집'])
  } finally {
    release()
  }
  await expect(p.locator('.saved')).toContainText('저장 실패')
  await input.fill('재시도할 최종 편집')
  await p.locator('.saved').click()
  await saved(p)
  expect(maxActive).toBe(1)
  expect(values).toEqual(['첫 편집', '두 번째 편집', '재시도할 최종 편집'])
  await p.reload()
  await expect(input).toHaveText('재시도할 최종 편집')
})

test('로컬 텍스트 합치기, AI 작성 키 안내와 분석 이미지 누락 오류를 확인한다', async ({ ui: p }) => {
  for (const [name, kind] of [
    ['Text Merge', 'merge'],
    ['AI Assistant', 'assistant'],
    ['Image Analyzer', 'analyze'],
  ]) {
    await p.getByLabel('노드 추가', { exact: true }).click()
    await p.getByPlaceholder('노드 검색').fill(name)
    await p.keyboard.press('Enter')
    const node = p.locator('.nl-' + kind)
    await expect(node).toBeVisible()
    await node.locator('textarea').fill('따뜻한 오후의 빛')
    if (kind === 'merge') {
      await node.getByText('텍스트 합치기', { exact: true }).click()
      await expect(node.locator('.nl-result')).toHaveText('따뜻한 오후의 빛')
    } else if (kind === 'assistant') {
      await node.getByText('작성하기', { exact: true }).click()
      await expect(p.getByText('API 키 필요')).toBeVisible()
      await p.keyboard.press('Escape')
    } else {
      await node.getByText('이미지 분석', { exact: true }).click()
      await expect(p.getByRole('status').filter({ hasText: '이미지를 연결' })).toBeVisible()
    }
  }
})

test('휠 확대와 트랙패드 이동은 구분되고 뷰포트를 복원한다', async ({ ui: p }) => {
  const scale = p.locator('.percent')
  const readZoom = async () => Number.parseInt((await scale.innerText()).replace('%', ''))
  const before = await readZoom()
  await p.mouse.move(70, 220)
  await p.mouse.wheel(0, -120)
  await expect.poll(readZoom).toBeGreaterThan(before)
  const zoomed = await readZoom()
  const node = p.locator('.nl-generate')
  const x = (await node.boundingBox())!.x
  await p.mouse.wheel(60, 8)
  await expect.poll(async () => (await node.boundingBox())!.x).toBeLessThan(x)
  expect(await readZoom()).toBe(zoomed)
  await p.waitForTimeout(380)
  await saved(p)
  await p.reload()
  await expect.poll(readZoom).toBe(zoomed)
})
