import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { block, empty, wire } from '../../src/canvas/graph'
import type { Workspace } from '../../shared/model'
import { saved, test, workspaceDraft } from './fixture'

test.use({
  subscription: {
    catalog: async () => ({
      models: [
        { id: 'test', label: 'Test', efforts: ['low'], defaultEffort: 'low', isDefault: true, vision: true },
      ],
    }),
    generate: async ({ count }) => ({
      images: await Promise.all(
        Array.from({ length: count }, async (_, i) => {
          const bytes = await sharp({
            create: { width: 12, height: 12, channels: 3, background: i ? 'red' : 'blue' },
          })
            .png()
            .toBuffer()
          return bytes.toString('base64')
        }),
      ),
    }),
  },
})

const endpoint = (p: Page, path: string) => new URL('/api/' + path, p.url()).href
const approve = (p: Page) => p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()

for (const shared of [true, false]) {
  test(`${shared ? '같은 후보를 쓰는 Compare' : '서로 다른 후보를 쓰는 Select'} 두 개 중 두 번째만 확정한다`, async ({
    ui: p,
  }) => {
    await saved(p)
    const response = await p.request.get(endpoint(p, 'workspace'))
    const w: Workspace = await response.json()
    const c = w.canvases[0]
    const [left, right, , sample] = c.nodes
    const choices = [left.data.assetId!, right.data.assetId!]
    const targets = [0, 1].map((i) =>
      shared
        ? block('compare', 380, 440 * i)
        : block('generate', 430 * i, 0, {
            text: 'scene',
            sample: true,
            mode: 'select',
            batch: i ? choices : sample.data.batch,
          }),
    )
    c.nodes = shared ? [left, right, ...targets] : targets
    c.edges = shared ? targets.flatMap((node) => [wire(left, node.id), wire(right, node.id)]) : []
    delete c.viewport
    const put = await p.request.put(endpoint(p, 'workspace'), {
      data: w,
      headers: { 'X-Workspace-Revision': response.headers()['x-workspace-revision'] },
    })
    expect(put.ok()).toBe(true)
    await p.reload()
    await p.getByRole('button', { name: '전체 실행', exact: true }).click()
    await expect(p.locator('.nl-phase.nl-choosing')).toHaveCount(2)
    const second = p.locator(`[data-id="${targets[1].id}"]`)
    await second
      .locator(shared ? '.nl-pick' : '.nl-gallery button')
      .last()
      .click()
    const confirmed = p.waitForResponse((r) => r.url().endsWith('/choose'))
    await second.getByRole('button', { name: '선택한 이미지로 계속' }).click()
    const result = await confirmed
    expect(result.request().postDataJSON()).toEqual({ node: targets[1].id, asset: choices[1] })
    expect(result.ok()).toBe(true)
    await expect(second.locator('.nl-phase')).toHaveText('완료')
    await expect(p.locator(`[data-id="${targets[0].id}"] .nl-phase`)).toHaveText('선택 대기')
    await p.getByTitle('1번으로 계속').click()
    await expect(p.locator('.nl-phase.nl-choosing')).toHaveCount(0)
  })
}

for (const path of ['plans', 'workspace', 'runs']) {
  test(`${path} 대기 중 중단한 실행은 제출하지 않거나 접수 즉시 취소한다`, async ({ ui: p }) => {
    await saved(p)
    await expect(p.locator('.gpt-connection[data-connected=true]')).toBeVisible()
    const sent: string[] = []
    p.on('request', (r) => {
      if (r.url() === endpoint(p, 'runs') && r.method() === 'POST') sent.push(r.postDataJSON().id)
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = p.waitForRequest(endpoint(p, path))
    const finished = p.waitForResponse(endpoint(p, path))
    await p.route(
      endpoint(p, path),
      async (route) => {
        if (path === 'runs') await gate
        const response = await route.fetch()
        if (path !== 'runs') await gate
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    try {
      await p.getByText('Select', { exact: true }).click()
      await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
      await approve(p)
      await started
      await p.locator('.stop').click()
    } finally {
      release()
    }
    expect((await finished).ok()).toBe(true)
    await expect(p.getByRole('button', { name: '전체 실행', exact: true })).toBeVisible()
    await p.getByRole('button', { name: '실행 대기열' }).click()
    if (path === 'runs') {
      await expect(p.locator('.run-record')).toContainText('중단')
      expect(sent).toHaveLength(1)
    } else {
      expect(sent).toEqual([])
      await expect(p.getByRole('dialog')).toContainText('아직 실행한 작업이 없습니다.')
    }
  })
}

test('접수 알림 뒤 중단하면 응답이 유실돼도 재제출하거나 두 번 취소하지 않는다', async ({ ui: p }) => {
  await saved(p)
  await expect(p.locator('.gpt-connection[data-connected=true]')).toBeVisible()
  const posts: string[] = []
  p.on('request', (r) => {
    if (r.method() === 'POST' && r.url().startsWith(endpoint(p, 'runs'))) posts.push(r.url())
  })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const runs = endpoint(p, 'runs')
  await p.route(
    runs,
    async (route) => {
      await route.fetch()
      await gate
      await route.abort('failed')
    },
    { times: 1 },
  )
  try {
    await p.getByText('Select', { exact: true }).click()
    await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
    await approve(p)
    await expect(p.locator('.nl-phase.nl-choosing')).toBeVisible()
    const cancelled = p.waitForResponse((r) => r.url().endsWith('/cancel'))
    await p.locator('.stop').click()
    expect((await cancelled).ok()).toBe(true)
  } finally {
    release()
  }
  await expect(p.getByRole('button', { name: '전체 실행', exact: true })).toBeVisible()
  expect(posts).toEqual([runs, expect.stringMatching(/\/cancel$/)])
})

function pause() {
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  return { wait, release }
}

test('접수 응답 전에 취소가 실패하면 같은 실행을 다시 중단하고 새 실행을 시작한다', async ({ ui: p }) => {
  await saved(p)
  await expect(p.locator('.gpt-connection[data-connected=true]')).toBeVisible()
  const runs = endpoint(p, 'runs')
  const cancels: string[] = []
  const ack = pause()
  const retry = pause()
  const nextPlan = pause()
  await p.route(
    runs,
    async (route) => {
      const response = await route.fetch()
      await ack.wait
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await p.route('**/runs/*/cancel', async (route) => {
    cancels.push(route.request().url())
    if (cancels.length === 1) return route.abort('failed')
    await retry.wait
    await route.continue()
  })
  const stop = p.locator('.stop')
  const runAll = p.getByRole('button', { name: '전체 실행', exact: true })
  try {
    const sent = p.waitForRequest(runs)
    await p.getByText('Select', { exact: true }).click()
    await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
    await approve(p)
    const cancel = runs + '/' + (await sent).postDataJSON().id + '/cancel'
    await expect(p.locator('.nl-phase.nl-choosing')).toBeVisible()
    await stop.click()
    await expect(p.locator('.toast')).toBeVisible()
    expect(cancels).toEqual([cancel])
    await stop.click()
    await expect.poll(() => cancels).toEqual([cancel, cancel])
    await stop.click()
    retry.release()
    await expect(runAll).toBeVisible()

    await p.route(endpoint(p, 'plans'), async (route) => {
      await nextPlan.wait
      await route.continue()
    })
    await runAll.click()
    await expect(stop).toBeVisible()
    const refreshed = p.waitForResponse('**/runs?after=*')
    ack.release()
    await refreshed
    await stop.click()
    await expect(runAll).toBeVisible()
    expect(cancels).toEqual([cancel, cancel])
  } finally {
    ack.release()
    retry.release()
    nextPlan.release()
  }
})

for (const timing of ['취소 실패 후', '첫 중단 전']) {
  test(`${timing} 같은 캔버스에 새 실행이 생겨도 원래 실행을 표시하고 다시 중단한다`, async ({ ui: p }) => {
    const { workspace, save } = await workspaceDraft(p)
    const canvas = workspace.canvases[0]
    const [first, second] = ['첫 실행', '다른 탭'].map((text, i) =>
      block('generate', 430 * i, 0, { text, count: 2, mode: 'select' }),
    )
    canvas.nodes = [first, second]
    canvas.edges = []
    delete canvas.viewport
    await save()
    await p.reload()
    await expect(p.locator('.gpt-connection[data-connected=true]')).toBeVisible()
    const runs = endpoint(p, 'runs')
    const ack = pause()
    await p.route(
      runs,
      async (route) => {
        const response = await route.fetch()
        await ack.wait
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    const cancels: string[] = []
    await p.route('**/runs/*/cancel', (route) => {
      cancels.push(route.request().url())
      return cancels.length === 1 ? route.abort('failed') : route.continue()
    })
    const a = p.locator(`[data-id="${first.id}"]`)
    const b = p.locator(`[data-id="${second.id}"]`)
    const stop = p.locator('.stop')
    try {
      const sent = p.waitForRequest(runs)
      await a.getByRole('button', { name: '이미지 생성', exact: true }).click()
      await approve(p)
      const cancel = runs + '/' + (await sent).postDataJSON().id + '/cancel'
      await expect(a.locator('.nl-phase.nl-choosing')).toBeVisible()
      const failCancel = async () => {
        await stop.click()
        await expect(p.locator('.toast')).toBeVisible()
      }
      if (timing === '취소 실패 후') await failCancel()
      const plan = await p.request.post(endpoint(p, 'plans'), {
        data: {
          source: canvas,
          effective: [{ id: second.id, model: 'test', effort: 'low' }],
          defaults: workspace.gpt,
          options: { scope: 'node', ids: [second.id] },
        },
      })
      await expect(plan).toBeOK()
      const newer = crypto.randomUUID()
      const accepted = await p.request.post(runs, { data: { id: newer, plan: (await plan.json()).id } })
      await expect(accepted).toBeOK()
      await p.getByRole('button', { name: '실행 대기열' }).click()
      await expect(p.locator('.run-record .run-summary [data-state=choosing]')).toHaveCount(2)
      await p.keyboard.press('Escape')
      await expect(a.locator('.nl-phase.nl-choosing')).toBeVisible()
      if (timing === '첫 중단 전') await failCancel()
      const retried = p.waitForResponse('**/runs/*/cancel')
      await stop.click()
      expect((await retried).ok()).toBe(true)
      expect(cancels).toEqual([cancel, cancel])
      await expect(b.locator('.nl-phase.nl-choosing')).toBeVisible()
      await stop.click()
      await expect(p.getByRole('button', { name: '전체 실행', exact: true })).toBeVisible()
      expect(cancels).toEqual([cancel, cancel, runs + '/' + newer + '/cancel'])
    } finally {
      ack.release()
    }
  })
}

test('다른 캔버스에서 제출 대기 중에도 현재 캔버스만 중단하고 다시 실행한다', async ({ ui: p }) => {
  await saved(p)
  const workspace = endpoint(p, 'workspace')
  const response = await p.request.get(workspace)
  const w: Workspace = await response.json()
  const [a, b] = ['계획 대기', '선택 대기'].map((name) => ({
    ...empty('', name),
    nodes: [block('generate', 0, 0, { text: name, count: 2, mode: 'select' })],
  }))
  const created = await p.request.put(workspace, {
    data: { ...w, canvases: [a, b], active: b.id },
    headers: { 'X-Workspace-Revision': response.headers()['x-workspace-revision'] },
  })
  expect(created.ok()).toBe(true)
  await p.reload()
  const switchTo = async (name: string, submitting: boolean) => {
    await p.getByRole('button', { name: '캔버스 열기' }).click()
    const remove = p.getByRole('button', { name: '캔버스 삭제' })
    await expect(remove.last()).toBeDisabled()
    await expect(remove.first()).toBeEnabled({ enabled: !submitting })
    await p.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  }
  const runAll = p.getByRole('button', { name: '전체 실행', exact: true })
  const run = async () => {
    await expect(p.locator('.gpt-connection[data-connected=true]')).toBeVisible()
    await runAll.click()
    await approve(p)
  }
  await run()
  await expect(p.locator('.nl-phase.nl-choosing')).toBeVisible()
  await switchTo(a.name, false)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await p.route(
    endpoint(p, 'plans'),
    async (route) => {
      const response = await route.fetch()
      await gate
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  try {
    await run()
    await expect(p.locator('.stop')).toBeVisible()
    await switchTo(b.name, true)
    await p.locator('.stop').click()
    await expect(runAll).toBeVisible()
    // Canvas B already has its images, so the second run only needs a choice.
    await runAll.click()
    await expect(p.locator('.nl-phase.nl-choosing')).toBeVisible()
    await switchTo(a.name, true)
    await expect(p.locator('.stop')).toBeVisible()
  } finally {
    release()
  }
  await expect(p.locator('.nl-phase.nl-choosing')).toBeVisible()
})

test('접수 직후 목록 조회가 실패해도 재승인을 막고 같은 실행을 다시 중단한다', async ({ ui: p }) => {
  await expect(p.locator('.gpt-connection[data-connected=true]')).toBeVisible()
  const ack = pause()
  const feed = pause()
  await p.route('**/runs?after=*', async (route) => {
    await feed.wait
    await route.continue()
  })
  await p.route(
    '**/runs?after=*',
    async (route) => {
      await ack.wait
      await route.abort('failed')
    },
    { times: 1 },
  )
  const cancels: string[] = []
  await p.route('**/runs/*/cancel', (route) => {
    cancels.push(route.request().url())
    return cancels.length === 1 ? route.abort('failed') : route.continue()
  })
  try {
    const runs = endpoint(p, 'runs')
    const accepted = p.waitForResponse(runs)
    const run = p.getByRole('button', { name: '이미지 생성', exact: true })
    await p.getByText('Select', { exact: true }).click()
    await run.click()
    await approve(p)
    const response = await accepted
    expect(response.status()).toBe(202)
    const cancel = runs + '/' + (await response.json()).id + '/cancel'
    ack.release()
    await expect(p.locator('.queue-toggle')).toContainText('!')
    await expect(run).toBeDisabled()
    await p.locator('.stop').click()
    await expect(p.locator('.toast')).toBeVisible()
    expect(cancels).toEqual([cancel])
    const retried = p.waitForResponse(cancel)
    await p.locator('.stop').click()
    expect((await retried).ok()).toBe(true)
    expect(cancels).toEqual([cancel, cancel])
  } finally {
    ack.release()
    feed.release()
  }
  await expect(p.getByRole('button', { name: '전체 실행', exact: true })).toBeVisible()
})
