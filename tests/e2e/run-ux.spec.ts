import { expect, type Page } from '@playwright/test'
import { saved, test } from './fixture'
import { block, wire } from '../../src/canvas/graph'
import type { Canvas, Workspace } from '../../shared/model'
import type { RunView, StepState } from '../../shared/runtime'

async function editSample(p: Page, edit: (canvas: Canvas) => void) {
  await saved(p)
  const url = new URL('/api/workspace', p.url()).href
  const workspace: Workspace = await (await p.request.get(url)).json()
  edit(workspace.canvases[0])
  expect((await p.request.put(url, { data: workspace })).ok()).toBe(true)
  await p.reload()
}

test('API 승인 전에 원래 선택한 노드와 예상 비용을 확인하고 취소한다', async ({ ui: p }) => {
  await p.route('**/api/status', async (route) => {
    const status = await (await route.fetch()).json()
    await route.fulfill({ json: { ...status, key: true } })
  })
  const title = 'Lookbook_' + 'Alpine'.repeat(30)
  await editSample(p, (canvas) => {
    canvas.project = 'Winter collection'
    const generator = canvas.nodes.find((node) => node.data.kind === 'generate')!
    generator.data = { ...generator.data, title, stale: true }
    generator.selected = true
  })
  const jobs: string[] = []
  p.on('request', (request) => {
    if (request.url().endsWith('/api/job')) jobs.push(request.url())
  })
  await p.setViewportSize({ width: 860, height: 620 })
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await p.keyboard.press('Control+Enter')
  const dialog = p.getByRole('dialog', { name: 'Run selection' })
  await expect(dialog).toContainText(title)
  await expect(dialog).toContainText('알파인 룩북')
  await expect(dialog).not.toContainText('Winter collection')
  await expect(dialog).toContainText('Estimated requests 1 · Images 2')
  await expect(dialog).toContainText('OpenAI API')
  await expect(dialog).toContainText(/About \$0\.\d+/)
  await expect(dialog.getByRole('button', { name: 'Run', exact: true })).toBeInViewport()
  expect(await dialog.locator('.dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)

  await p.getByRole('button', { name: 'Run all', exact: true }).click()
  const all = p.getByRole('dialog', { name: 'Run all' })
  await expect(all).toContainText('Entire canvas')
  await expect(all).not.toContainText(title)
  await p.keyboard.press('Escape')
  expect(jobs).toEqual([])
})

test('로컬 요청만 있는 경우 외부 전송과 구독 사용량을 구분한다', async ({ ui: p }) => {
  await editSample(p, (canvas) => {
    for (const image of canvas.nodes.filter((node) => node.data.kind === 'image')) {
      const upscale = block('upscale', 1250, image.position.y)
      canvas.nodes.push(upscale)
      canvas.edges.push(wire(image, upscale.id))
    }
  })
  await p.getByRole('button', { name: '전체 실행', exact: true }).click()
  const dialog = p.getByRole('dialog', { name: '전체 실행' })
  await expect(dialog).toContainText('예상 요청 2건 · 생성 0장')
  await expect(dialog).toContainText('Mac에서 처리합니다.')
  await expect(dialog).toContainText('보내지 않습니다')
  await expect(dialog).not.toContainText(/\$|ChatGPT 구독/)
  await dialog.getByRole('button', { name: '취소' }).click()
})

function record(name: string, state: StepState, step: Partial<RunView['steps'][number]> = {}): RunView {
  return {
    id: name,
    canvas: name,
    name,
    created: Date.UTC(2026, 2, 12, 7, 20),
    state,
    detached: false,
    steps: [
      { id: 'first', title: 'Source', state: 'success' },
      { id: 'next', title: 'Portrait', state, ...step },
    ],
  }
}

async function loadQueue(p: Page, runs: RunView[]) {
  await p.route('**/api/runs?after=*', (route) =>
    route.fulfill({ json: { cursor: 0, changes: [], assets: [], runs } }),
  )
  await p.reload()
}

test.describe('구독 실행', () => {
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
      generate: async () => {
        throw new Error('Unexpected generation')
      },
    },
  })

  test('참조 최적화와 사용량을 확인한 다음 취소하면 대기열에 추가되지 않는다', async ({ ui: p }) => {
    const runs: string[] = []
    p.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/api/runs')) runs.push(request.url())
    })
    await p.getByLabel('참조 최적화', { exact: false }).check()
    await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
    const dialog = p.getByRole('dialog', { name: '이 노드만 실행' })
    await expect(dialog).toContainText('Image Generator')
    await expect(dialog).toContainText('예상 요청 1건 · 생성 2장')
    await expect(dialog).toContainText('ChatGPT 구독')
    await expect(dialog).toContainText('유료 API로 전환하지 않습니다')
    await expect(dialog).toContainText('1,536px WebP')
    await expect(dialog).not.toContainText('$')
    await dialog.getByRole('button', { name: '취소' }).press('Enter')
    await p.getByRole('button', { name: '실행 대기열' }).click()
    await expect(p.getByRole('dialog')).toContainText('아직 실행한 작업이 없습니다.')
    expect(runs).toEqual([])
  })

  test('작업별 상태와 진행도, 필터 건수, 전송 확인 경고를 함께 표시한다', async ({ ui: p }) => {
    await p.setViewportSize({ width: 860, height: 620 })
    await p.route('**/api/runs/Print/cancel', (route) =>
      route.fulfill({ status: 409, json: { error: '작업 상태가 변경되었습니다. 다시 확인하세요.' } }),
    )
    const title = 'Collection_' + 'Portrait'.repeat(15)
    const partial = record('Series', 'running')
    partial.steps.push({ id: 'extra', title: 'Detail', state: 'failed' })
    await loadQueue(p, [
      record('Archive', 'success'),
      record('Draft', 'stopped'),
      record('Print', 'waiting'),
      record(title, 'running'),
      record('Compare', 'choosing'),
      record('Check', 'uncertain'),
      record('Retry', 'failed', {
        retryToken: 'token',
        attempt: { prompt: 'Soft light', images: [], model: 'Test' },
      }),
      partial,
    ])
    await p.getByLabel('인터페이스 언어').selectOption('en')
    await p.getByRole('button', { name: 'Run queue' }).click()
    const queue = p.getByRole('dialog', { name: 'Run queue' })
    const attention = queue.getByRole('button', { name: 'Needs attention 4' })
    await attention.press('Enter')
    await expect(attention).toHaveAttribute('aria-pressed', 'true')
    await expect(queue.getByRole('article')).toHaveCount(4)
    await expect(queue.getByRole('article', { name: 'Series' })).toContainText('Failed')
    await queue.getByText('View previous request').click()
    await expect(queue.getByText('Soft light')).toBeVisible()
    await expect(queue.getByRole('button', { name: 'Review and retry' })).toBeVisible()

    await queue.getByRole('button', { name: 'Active 2' }).click()
    await expect(queue.getByRole('alert')).toContainText('GPT dispatch paused')
    await expect(queue.getByRole('article')).toHaveCount(2)
    const active = queue.getByRole('article', { name: title })
    await expect(active).toContainText('Running')
    await expect(active).toContainText(/Mar \d+, 2026/)
    await expect(active.getByRole('progressbar')).toHaveAttribute('value', '1')
    await expect(active.getByRole('progressbar')).toHaveAttribute('max', '2')
    await expect(active.getByRole('button', { name: 'Stop' })).toBeInViewport()
    expect(await active.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await queue.getByRole('article', { name: 'Print' }).getByRole('button', { name: 'Stop' }).click()
    await expect(queue.getByRole('status')).toContainText('The run changed. Review it again.')

    await queue.getByRole('button', { name: 'Finished 2' }).click()
    await expect(queue.getByRole('article')).toHaveCount(2)
    await expect(queue).toContainText('Completed')
    await expect(queue).toContainText('Stopped')
    await queue.getByRole('button', { name: 'All 8' }).click()
    await expect(queue.getByRole('article')).toHaveCount(8)
    await p.keyboard.press('Escape')
    await expect(queue).toHaveCount(0)
    await expect(p.getByRole('button', { name: 'Run queue' })).toBeFocused()
  })

  test('선택 대기 중인 후보를 고르면 필터를 유지하고 전체 목록으로 돌아갈 수 있다', async ({ ui: p }) => {
    const [asset] = await (await p.request.get(new URL('/api/assets', p.url()).href)).json()
    const runs = [record('Campaign', 'choosing', { candidates: [asset.id] })]
    const actions: object[] = []
    await p.route('**/api/runs/Campaign/choose', (route) => {
      actions.push(route.request().postDataJSON())
      runs[0] = record('Campaign', 'success')
      return route.fulfill({ json: { id: 'Campaign' } })
    })
    await loadQueue(p, runs)
    await p.getByRole('button', { name: '실행 대기열' }).click()
    const queue = p.getByRole('dialog', { name: '실행 대기열' })
    await queue.getByRole('button', { name: '확인 필요 1' }).click()
    await queue.getByRole('button', { name: '후보 1' }).press('Enter')
    await expect(queue.getByRole('button', { name: '확인 필요 0' })).toHaveAttribute('aria-pressed', 'true')
    await expect(queue.getByRole('article')).toHaveCount(0)
    await queue.getByRole('button', { name: '전체 작업 보기' }).click()
    await expect(queue.getByRole('article')).toContainText('완료')
    expect(actions).toEqual([{ node: 'next', asset: asset.id }])
  })
})
