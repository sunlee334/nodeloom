import { expect, type Locator } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { test, workspaceDraft } from './fixture'

async function holdUpload(input: Locator, files: Parameters<Locator['setInputFiles']>[0]) {
  const p = input.page()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await p.route(
    '**/api/assets',
    async (route) => {
      await gate
      await route.continue()
    },
    { times: 1 },
  )
  const pending = p.waitForRequest('**/api/assets')
  await input.setInputFiles(files)
  await pending
  return release
}

for (const action of ['추가', '교체']) {
  test('이미지 ' + action + '가 완료돼도 나중에 연 캐릭터 스튜디오의 설명을 유지한다', async ({ ui: p }) => {
    const adding = action === '추가'
    if (adding) await p.locator('.library-btn').click()
    const input = adding ? p.locator('.upload input') : p.getByLabel('이미지 업로드', { exact: true }).first()
    const release = await holdUpload(input, 'public/examples/ridge.webp')
    await p.locator('.character-btn').click()
    const description = p.getByLabel('인물 설명', { exact: true })
    await description.fill('새 캐릭터 초안')
    await expect(description).toHaveValue('새 캐릭터 초안')
    release()

    const images = p.locator('.nl-image img')
    await expect(images.nth(adding ? 2 : 0)).toHaveAttribute('alt', 'ridge')
    await expect(images).toHaveCount(adding ? 3 : 2)
    await expect(description).toHaveValue('새 캐릭터 초안')
  })
}

async function photos() {
  return [
    { name: 'first.webp', mimeType: 'image/webp', buffer: await readFile('public/examples/glacier.webp') },
    { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('bad') },
    { name: 'last.webp', mimeType: 'image/webp', buffer: await readFile('public/examples/ridge.webp') },
  ]
}

test('라이브러리에서 손상된 파일 이름을 알리고 나머지를 선택 순서로 캔버스에 추가한다', async ({ ui: p }) => {
  await p.locator('.library-btn').click()
  await p.locator('.upload input').setInputFiles(await photos())
  await expect.soft(p.locator('.toast')).toContainText('broken.png')
  await expect(p.locator('.nl-image')).toHaveCount(4)
  const { workspace } = await workspaceDraft(p)
  expect(workspace.canvases[0].nodes.slice(-2).map((node) => node.data.title)).toEqual(['first', 'last'])
})

test('캐릭터 스튜디오에서 손상된 파일 이름을 알리고 나머지를 선택 순서로 표시한다', async ({ ui: p }) => {
  await p.locator('.character-btn').click()
  await p.locator('.character-upload input').setInputFiles(await photos())
  await expect(p.locator('.character-upload [role=alert]')).toContainText('broken.png')
  await expect(p.locator('.character-tile').nth(0)).toHaveText('first')
  await expect(p.locator('.character-tile').nth(1)).toHaveText('last')
})

for (const scope of ['선택한 생성 노드', '전체 캔버스']) {
  test('업로드가 끝나도 템플릿 창을 열 때의 ' + scope + '를 저장한다', async ({ ui: p }) => {
    await p.locator('.library-btn').click()
    const release = await holdUpload(p.locator('.upload input'), 'public/examples/ridge.webp')
    const selected = scope === '선택한 생성 노드'
    if (selected) await p.locator('.nl-generate .nl-title').click()
    await p.getByTitle('템플릿 저장').click()
    await p.getByPlaceholder('템플릿 이름').fill('촬영')
    release()

    await expect(p.locator('.nl-image')).toHaveCount(3)
    await p.getByRole('button', { name: '저장', exact: true }).click()
    const { workspace } = await workspaceDraft(p)
    const template = workspace.templates.at(-1)!
    expect(template.name).toBe('촬영')
    expect(template.nodes.map((n) => n.data.kind)).toEqual(
      selected ? ['generate'] : ['image', 'image', 'prompt', 'generate'],
    )
    expect(template.edges).toHaveLength(selected ? 0 : 3)
    expect(workspace.canvases[0].nodes.at(-1)?.data.title).toBe('ridge')
  })
}

test('업로드 중에 연 Result Studio에서 실패한 파일명을 확인하고 검색어를 유지한다', async ({ ui: p }) => {
  await p.locator('.library-btn').click()
  const release = await holdUpload(p.locator('.upload input'), await photos())
  await p.locator('.studio-btn').click()
  const studio = p.getByRole('dialog', { name: 'Result Studio' })
  const search = studio.getByLabel('결과 검색')
  await search.fill('모델')
  release()

  await expect(p.locator('.nl-image')).toHaveCount(4)
  await expect(studio.getByRole('status').filter({ hasText: 'broken.png' })).toBeVisible()
  await expect(search).toHaveValue('모델')
})
