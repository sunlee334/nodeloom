import { expect, type Page } from '@playwright/test'
import { saved, test } from './fixture'
import type { GPTModel, Job } from '../../shared/model'

const models: GPTModel[] = [
  {
    id: 'gpt-a',
    label: 'GPT A',
    efforts: ['low', 'high'],
    defaultEffort: 'low',
    isDefault: true,
    vision: true,
  },
  {
    id: 'gpt-b',
    label: 'GPT B',
    efforts: ['medium', 'max'],
    defaultEffort: 'medium',
    isDefault: false,
    vision: true,
  },
]

async function setup(p: Page, available = models) {
  const jobs: Job[] = []
  await p.route('**/api/status', (route) =>
    route.fulfill({
      json: {
        chatgpt: { models: available },
        key: false,
        costs: {},
        month: 0,
        imageModel: 'gpt-a',
        textModel: 'gpt-a',
      },
    }),
  )
  await p.route('**/api/job', async (route) => {
    const job = route.request().postDataJSON()
    jobs.push(job)
    const assets = await (await p.request.get(new URL('/api/assets', p.url()).href)).json()
    await route.fulfill({
      json: job.kind === 'generate' ? { assets: assets.slice(0, job.count) } : { assets: [], text: 'Done' },
    })
  })
  await saved(p)
  await p.reload()
  await expect(p.getByLabel('ChatGPT 설정', { exact: true })).toBeVisible()
  return jobs
}

test('ChatGPT 작업별 기본값과 노드별 GPT·추론 강도를 저장하고 실제 요청에 반영한다', async ({ ui: p }) => {
  const jobs = await setup(p)
  const field = (label: string) => p.getByLabel(label, { exact: true })
  await field('ChatGPT 설정').click()
  await field('이미지 기본 모델').selectOption('gpt-b')
  await field('이미지 기본 추론 강도').selectOption('max')
  await field('텍스트 기본 모델').selectOption('gpt-a')
  await field('텍스트 기본 추론 강도').selectOption('high')
  await p.keyboard.press('Escape')
  const model = field('이미지 생성 모델')
  const effort = field('이미지 생성 추론 강도')
  await expect(model).toHaveValue('')
  await expect(effort).toHaveAttribute('title', 'max')
  await model.selectOption('gpt-a')
  await effort.selectOption('high')
  await model.selectOption('gpt-b')
  await expect(effort).toHaveValue('')
  await expect(effort).toHaveAttribute('title', 'medium')
  await expect(effort.locator('option[value="high"]')).toHaveCount(0)
  await model.selectOption('')
  await expect(effort).toHaveAttribute('title', 'max')
  await model.selectOption('gpt-a')
  await effort.selectOption('high')
  await saved(p)
  await p.reload()
  await expect(model).toHaveValue('gpt-a')
  await expect(effort).toHaveValue('high')
  await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
  const confirm = p.getByRole('dialog')
  await expect(confirm).toContainText('ChatGPT 구독')
  await expect(confirm).not.toContainText('$')
  expect(jobs).toHaveLength(0)
  await confirm.getByRole('button', { name: '실행', exact: true }).click()
  await expect.poll(() => jobs.length).toBe(1)
  expect(jobs[0]).toMatchObject({ model: 'gpt-a', effort: 'high', kind: 'generate' })
  await expect(p.locator('.nl-gallery button')).toHaveCount(4)
  await model.selectOption('')
  await effort.selectOption('')
  await expect(effort).toHaveAttribute('title', 'max')
  await field('노드 추가').click()
  await p.getByPlaceholder('노드 검색').fill('AI Assistant')
  await p.keyboard.press('Enter')
  await expect(field('AI Assistant 추론 강도')).toHaveAttribute('title', 'high')
  await p.locator('.nl-assistant textarea').fill('간결하게 작성')
  await p.locator('.nl-assistant').getByText('작성하기', { exact: true }).click()
  await confirm.getByRole('button', { name: '실행', exact: true }).click()
  await expect.poll(() => jobs.length).toBe(2)
  expect(jobs[1]).toMatchObject({ model: 'gpt-a', effort: 'high', kind: 'assistant' })
})

test('구독 연결이 없으면 로컬 편집은 유지하고 유료 API를 호출하지 않는다', async ({ ui: p }) => {
  const jobs = await setup(p, [])
  await expect(p.getByLabel('이미지 생성 모델', { exact: true })).toBeDisabled()
  await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
  await expect(p.getByRole('dialog')).toContainText('npm run chatgpt')
  await expect(p.getByRole('dialog')).not.toContainText('OPENAI_API_KEY')
  await p.keyboard.press('Escape')
  await p.getByLabel('시안 2').click()
  await saved(p)
  expect(jobs).toEqual([])
})

test('language switches immediately, survives reload, and leaves the canvas and model settings intact', async ({
  ui: p,
}) => {
  const jobs = await setup(p)
  const field = (label: string) => p.getByLabel(label, { exact: true })
  const workspace = () => p.request.get(new URL('/api/workspace', p.url()).href).then((r) => r.json())
  const text = '연필 드로잉 · pastel blue'
  await field('장면 설명').fill(text)
  await field('이미지 생성 모델').selectOption('gpt-b')
  await field('이미지 생성 추론 강도').selectOption('max')
  await saved(p)
  const before = await workspace()
  const writes: string[] = []
  p.on('request', (request) => {
    if (request.method() !== 'GET') writes.push(request.url())
  })
  await expect(p.locator('html')).toHaveAttribute('lang', 'ko')
  await field('인터페이스 언어').selectOption('en')
  await expect(p.locator('html')).toHaveAttribute('lang', 'en')
  await expect(p.locator('.saved')).toHaveText('Saved')
  await expect(field('Image generation reasoning effort')).toHaveValue('max')
  await expect(field('Image generation model')).toHaveValue('gpt-b')
  await expect(field('Scene description')).toHaveText(text)
  await field('Open canvases').click()
  const canvases = p.getByRole('dialog', { name: 'Manage canvases' })
  await expect(canvases.getByRole('searchbox')).toHaveAccessibleName('Search canvases and templates')
  await expect(canvases.getByRole('textbox')).toHaveAccessibleName('Canvas name')
  await expect(canvases).not.toContainText(/project/i)
  await canvases.getByRole('button', { name: 'New canvas' }).click()
  await expect(field('Canvas name')).toHaveValue('')
  await canvases.getByRole('button', { name: 'Cancel' }).click()
  await expect(field('Canvas name')).toHaveValue(before.canvases[0].name)
  await p.keyboard.press('Escape')
  await field('ChatGPT settings').click()
  await expect(field('Default text reasoning effort')).toBeEnabled()
  await expect(field('Default image model')).toBeEnabled()
  await expect(p.getByRole('dialog')).not.toContainText(/[가-힣]/)
  await p.keyboard.press('Escape')
  await p.getByTitle('Image library', { exact: true }).click()
  await expect(p.getByRole('dialog', { name: 'Image library' })).toBeVisible()
  await p.keyboard.press('Escape')
  await field('Result Studio').click()
  await expect(field('Search results')).toBeVisible()
  await p.getByRole('button', { name: 'Canvas versions' }).click()
  await expect(p.getByRole('button', { name: 'Save version' })).toBeVisible()
  await p.keyboard.press('Escape')
  await p.reload()
  await expect(field('Interface language')).toHaveValue('en')
  await expect(field('Scene description')).toHaveText(text)
  await expect(field('Image generation reasoning effort')).toHaveValue('max')
  await field('Interface language').selectOption('ko')
  await expect(field('이미지 생성 추론 강도')).toHaveValue('max')
  await expect(field('장면 설명')).toHaveText(text)
  await saved(p)
  expect(await workspace()).toEqual(before)
  expect(writes).toEqual([])
  expect(jobs).toEqual([])
})

test('language switching works without storage and the offline guide follows the interface', async ({
  ui: p,
}) => {
  await p.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('unavailable')
      },
    })
  })
  await setup(p, [])
  await p.route('**/api/status', (route) =>
    route.fulfill({
      json: {
        chatgpt: { models: [], error: 'Codex CLI에서 ChatGPT 계정으로 로그인하세요.' },
        key: false,
        imageModel: '',
        textModel: '',
        costs: {},
        month: 0,
      },
    }),
  )
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await p.getByLabel('ChatGPT settings').click()
  const dialog = p.getByRole('dialog')
  await expect(dialog).toContainText('Sign in to the Codex CLI')
  await expect(dialog).not.toContainText(/[가-힣]/)
  await expect(dialog).toContainText('npm run chatgpt')
  await p.keyboard.press('Escape')
  await p.getByLabel('Interface language').selectOption('ko')
  await expect(p.getByLabel('ChatGPT 설정')).toBeVisible()
})
