import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import sharp from 'sharp'
import { CodexError, UnsupportedModel } from '../../bridge/codex.ts'
import { bridge } from '../../bridge/service.ts'
import { createApp } from '../../server/app.ts'
import { Problem } from '../../server/jobs.ts'
import { chatGPT, type Subscription } from '../../server/subscription.ts'
import { connectionFile } from '../../shared/chatgpt.ts'
import { withModels } from '../../shared/graph/engine.ts'
import type { Canvas, Workspace } from '../../shared/model.ts'
import type { RunFeed } from '../../shared/runtime.ts'
import { api } from '../../src/api.ts'
import { block, empty, wire } from '../../src/canvas/graph.ts'

const models = [
  { id: 'live', label: 'Live', vision: true, isDefault: true, defaultEffort: 'low', efforts: ['low'] },
]
const provider = (generate: Subscription['generate']): Subscription => ({
  catalog: async () => ({ models }),
  generate,
})

async function setup(t: TestContext, subscription: Subscription, helper?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'nodeloom-queue-'))
  const server = createApp(dir, subscription).listen(0, '127.0.0.1')
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const local = globalThis.fetch
  const sizes = new Map<string, number>()
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    if (helper && url === helper + '/run') return local(url, init)
    assert(url.startsWith('/api/'))
    if (typeof init?.body === 'string') sizes.set(url, Buffer.byteLength(init.body))
    return local(base + url, init)
  })
  const save = (c: Canvas) => api.create({ canvases: [c], active: c.id, templates: [], cursor: 0 })
  const current = async () => ((await api.get()) as Workspace).canvases[0]
  async function settled() {
    for (let i = 0; i < 200; i++) {
      const feed: RunFeed = await api.runs(0)
      const run = feed.runs[0]
      if (run && ['failed', 'success', 'uncertain', 'stopped'].includes(run.state)) return run
      await wait(10)
    }
    throw new Error('Run still pending')
  }
  const plan = (source: Canvas, id: string, force = false) =>
    api.plan(withModels(source, models), source, undefined, { scope: 'node', ids: [id], force })
  return { save, current, settled, plan, sizes }
}

async function inputBatch() {
  const batch = []
  for (const background of ['red', 'blue']) {
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background } })
      .png()
      .toBuffer()
    batch.push((await api.upload(new File([new Uint8Array(bytes)], 'input.png'))).id)
  }
  return batch
}

test('All approval rejects stale partial results unless the run is forced', async (t) => {
  const calls: string[] = []
  const { save, current, plan, settled } = await setup(
    t,
    provider(async (req) => {
      calls.push(req.images[0])
      if (calls.length === 2 || calls.length === 4) throw new Problem(400, 'second input failed')
      return { images: [], text: 'reply' + calls.length }
    }),
  )
  const c = empty('', 'All')
  const source = block('generate', 0, 0, { batch: await inputBatch(), mode: 'all' })
  const target = block('analyze', 100, 0, { text: 'caption' })
  c.nodes = [source, target]
  c.edges = [wire(source, target.id)]
  await save(c)
  async function expectConflict(plan: string) {
    const response = await fetch('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: crypto.randomUUID(), plan }),
    })
    assert.equal(response.status, 409)
  }

  const delayed = await plan(c, target.id)
  const forced = await plan(c, target.id, true)
  const first = await plan(c, target.id)
  const key = crypto.randomUUID()
  await api.enqueue(key, first.id)
  assert.equal((await settled()).state, 'failed')
  assert.deepEqual(await api.enqueue(key, first.id), { id: key })
  await expectConflict(delayed.id)
  const retry = await plan(await current(), target.id)
  assert.equal(retry.count.requests, 1)

  await api.enqueue(crypto.randomUUID(), forced.id)
  assert.equal((await settled()).state, 'failed')
  const latest = await current()
  assert.deepEqual(latest.nodes[1].data.partial?.outputs, [['reply3']])
  await expectConflict(retry.id)
  const resumed = await plan(latest, target.id)
  assert.equal(resumed.count.requests, 1)
  await api.enqueue(crypto.randomUUID(), resumed.id)
  assert.equal((await settled()).state, 'success')
  assert.equal((await current()).nodes[1].data.resultText, 'reply3\nreply5')
  const [a, b] = calls
  assert.notEqual(a, b)
  assert.deepEqual(calls, [a, b, a, b, b])
})

test('a delayed forced All run keeps the images completed since the plan was made', async (t) => {
  let calls = 0
  const { save, current, plan, settled } = await setup(
    t,
    provider(async (request) => {
      if (++calls === 2) throw new Problem(400, 'second input failed')
      return { images: [request.images[0].split(',')[1]] }
    }),
  )
  const c = empty('', 'Gallery')
  const source = block('generate', 0, 0, { batch: await inputBatch(), mode: 'all' })
  const target = block('generate', 100, 0, { text: 'prompt', count: 1, mode: 'auto' })
  c.nodes = [source, target]
  c.edges = [wire(source, target.id)]
  await save(c)
  const forced = await plan(c, target.id, true)
  await api.enqueue(crypto.randomUUID(), (await plan(c, target.id)).id)
  assert.equal((await settled()).state, 'failed')
  const first = (await current()).nodes[1].data.history!
  assert.equal(first.length, 1)
  await api.enqueue(crypto.randomUUID(), forced.id)
  assert.equal((await settled()).state, 'success')
  const result = (await current()).nodes[1].data
  assert.equal(result.batch?.length, 2)
  assert.deepEqual(result.history, [...result.batch!, ...first])
  assert.equal(calls, 4)
})

for (const [kind, recovery] of [
  ['analyze', 'normal run'],
  ['analyze', 'queue retry'],
  ['analyze', 'manual Stop'],
  ['generate', 'normal run'],
  ['generate', 'queue retry'],
  ['generate', 'manual Stop'],
] as const) {
  test(kind + ' All keeps successful inputs on ' + recovery, async (t) => {
    const calls: string[] = []
    const stop = recovery === 'manual Stop'
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const { save, current, plan, settled } = await setup(
      t,
      provider(async (req) => {
        calls.push(req.images[0])
        if (calls.length === 2) {
          if (!stop) throw new Problem(400, 'test failure')
          await pending
        }
        if (req.kind === 'generate') return { images: [req.images[0].split(',')[1]] }
        return { images: [], text: 'reply' + calls.length }
      }),
    )
    const c = empty('', 'All')
    const batch = await inputBatch()
    const source = block('generate', 0, 0, { batch, mode: 'all', gpt: { model: 'gone' } })
    const target = block(kind, 100, 0, { text: 'prompt', count: 1, mode: 'auto' })
    c.nodes = [source, target]
    c.edges = [wire(source, target.id)]
    await save(c)
    const run = crypto.randomUUID()
    await api.enqueue(run, (await plan(c, target.id)).id)
    if (stop) {
      try {
        for (let i = 0; calls.length < 2 && i < 200; i++) await wait(10)
        assert.equal(calls.length, 2)
        assert.equal((await current()).nodes[1].data.partial?.outputs.length, 1)
        await api.action(run, 'cancel', {})
      } finally {
        release()
      }
    }
    const interrupted = await settled()
    assert.equal(interrupted.state, stop ? 'stopped' : 'failed')
    const stored = await current()
    const next = await plan(stored, target.id)
    assert.equal(next.count.requests, 1)
    assert.equal((await api.runs(0)).changes.length, 1)
    assert.equal(stored.nodes[1].data.resultText, undefined)
    const first = stored.nodes[1].data
    assert.equal(first.batch, undefined)
    if (kind === 'generate') {
      assert.equal(first.history?.length, 1)
      assert.deepEqual(first.partial?.outputs, [first.history])
    } else assert.deepEqual(first.partial?.outputs, [['reply1']])
    assert.equal((await plan(stored, target.id, true)).count.requests, 2)
    const edited = structuredClone(stored)
    edited.nodes[1].data.text = 'new prompt'
    assert.equal((await plan(edited, target.id)).count.requests, 2)
    if (recovery === 'queue retry') {
      await api.action(run, 'retry', {
        node: target.id,
        retryToken: interrupted.steps[0].retryToken,
        confirmed: true,
      })
    } else {
      await api.enqueue(crypto.randomUUID(), next.id)
    }
    assert.equal((await settled()).state, 'success')
    const result = (await current()).nodes[1].data
    if (stop) {
      assert.equal((await api.runs(0)).runs.find((r) => r.id === run)?.state, 'stopped')
      const history = await api.usage(c.id, target.id)
      assert.equal(history.length, 3)
      if (kind === 'generate') assert.ok(!result.batch?.includes(history[1].assets[0]))
      else assert.equal(history[1].text, 'reply2')
    }
    assert.equal(result.partial, undefined)
    if (kind === 'generate') {
      assert.equal(result.batch?.length, 2)
      assert.equal(result.batch?.[0], first.history?.[0])
      assert.deepEqual(result.history, result.batch)
    } else assert.equal(result.resultText, 'reply1\nreply3')
    assert.notEqual(calls[0], calls[1])
    assert.deepEqual(calls, [calls[0], calls[1], calls[1]])
  })
}

test('a missing GPT only blocks the step that needs it, including older plan callers', async (t) => {
  const { save, plan, settled } = await setup(
    t,
    provider(async (req) => {
      assert.equal(req.model, 'live')
      return { images: [], text: 'ok' }
    }),
  )
  const c = empty('', 'Models')
  const old = block('assistant', 0, 0, { text: 'old', gpt: { model: 'gone' } })
  const local = block('merge', 100, 0, { text: 'local' })
  const good = block('assistant', 200, 0, { text: 'active' })
  c.nodes = [old, local, good]
  c.edges = [wire(old, local.id)]
  old.data.resultText = 'retained'
  await save(c)
  await api.enqueue(crypto.randomUUID(), (await plan(c, good.id)).id)
  assert.equal((await settled()).state, 'success')
  const legacy = await fetch('/api/plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: c,
      canvas: withModels(c, models),
      options: { scope: 'node', ids: [local.id] },
    }),
  })
  assert.equal(legacy.status, 200)
  await assert.rejects(plan(c, old.id), /GPT/)
  await assert.rejects(
    api.plan(withModels(c, models), c, undefined, { scope: 'until', ids: [local.id] }),
    /GPT/,
  )
  const override = { id: good.id, model: 'live', effort: 'low' }
  for (const effective of [
    [{ ...override, id: local.id }],
    [override, override],
    [{ ...override, text: 'changed' }],
  ]) {
    const invalid = await fetch('/api/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: c, effective, options: { scope: 'node', ids: [good.id] } }),
    })
    assert.ok([400, 409].includes(invalid.status))
  }
})

test('a plan sends large UTF-8 prompts only once', async (t) => {
  const { save, plan, sizes } = await setup(
    t,
    provider(async () => assert.fail('local only')),
  )
  const c = empty('', 'Large')
  c.nodes = Array.from({ length: 100 }, () => block('prompt', 0, 0, { text: '송'.repeat(32000) }))
  await save(c)
  assert.equal((await plan(c, c.nodes[0].id)).count.requests, 0)
  assert.ok(sizes.get('/api/plans')! < 10 * 1024 ** 2)
})

test('effective GPT settings and attached outputs can cross 16 MB without blocking plans or edits', async (t) => {
  let calls = 0
  const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } })
    .png()
    .toBuffer()
  const { save, sizes, plan, settled } = await setup(
    t,
    provider(async () => {
      calls++
      return { images: [bytes.toString('base64')] }
    }),
  )
  const c = empty('', 'Large')
  c.nodes = Array.from({ length: 522 }, () => ({
    id: crypto.randomUUID(),
    type: 'block',
    position: { x: 0, y: 0 },
    data: { kind: 'generate', title: 'Image Generator', text: 'a'.repeat(31950) },
  }))
  await save(c)
  const { count } = await api.plan(withModels(c, models), c, undefined, { scope: 'all', ids: [] })
  assert.ok(sizes.get('/api/workspace')! < 16 * 1024 ** 2)
  assert.ok(sizes.get('/api/plans')! > 16 * 1024 ** 2)
  assert.equal(count.images, 522)
  assert.equal(count.requests, 522)
  await api.enqueue(crypto.randomUUID(), (await plan(c, c.nodes[0].id)).id)
  assert.equal((await settled()).state, 'success')
  const w = (await api.get())!
  assert.ok(Buffer.byteLength(JSON.stringify(w)) > 16 * 1024 ** 2)
  const canvas = w.canvases[0]
  assert.ok(canvas.nodes[0].data.batch?.length)
  canvas.name = 'Renamed'
  await api.save(w)
  const reopened = (await api.get())!
  assert.equal(reopened.canvases[0].name, 'Renamed')
  assert.deepEqual(reopened.canvases[0].nodes[0].data, canvas.nodes[0].data)
  canvas.nodes.push(block('note', 100, 100, { text: 'x'.repeat(32768) }))
  await assert.rejects(api.save(w), /16MB/)
  assert.equal((await api.get())!.canvases[0].nodes.length, 522)
  assert.equal(calls, 1)
})

test('oversize plans and workspaces report their own JSON limits', async (t) => {
  await setup(
    t,
    provider(async () => assert.fail('oversize')),
  )
  for (const [path, method, mb] of [
    ['workspace', 'PUT', 16],
    ['plans', 'POST', 32],
  ] as const) {
    const response = await fetch('/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: ' '.repeat(mb * 1024 ** 2) + '{}',
    })
    assert.equal(response.status, 413)
    const { error } = await response.json()
    assert.match(error, new RegExp(mb + 'MB'))
    assert.doesNotMatch(error, /파일/)
  }
})

async function setupBridge(t: TestContext, generate: Subscription['generate']) {
  const dir = await mkdtemp(join(tmpdir(), 'nodeloom-refusal-'))
  const token = crypto.randomUUID()
  const helper = bridge(token, { catalog: async () => models, generate }).listen(0, '127.0.0.1')
  t.after(async () => {
    helper.closeAllConnections()
    helper.close()
    await rm(dir, { recursive: true, force: true })
  })
  await once(helper, 'listening')
  const address = helper.address()
  assert(address && typeof address !== 'string')
  const ticket = join(dir, connectionFile)
  const connect = () => writeFile(ticket, JSON.stringify({ port: address.port, token }))
  await connect()
  t.mock.property(process, 'env', { ...process.env, NODELOOM_CHATGPT_DIR: dir, NODELOOM_CHATGPT_HOST: '' })
  const subscription = chatGPT(dir)
  const queue = await setup(t, subscription, 'http://127.0.0.1:' + address.port)
  return { ...queue, ticket, connect, subscription }
}

test('a preflight refusal fails one step, but uncertain delivery still pauses GPT', async (t) => {
  const { save, plan, settled } = await setupBridge(t, async ({ prompt }) => {
    if (prompt === 'preflight') throw new UnsupportedModel('model')
    if (prompt === 'uncertain') throw new CodexError('unknown response')
    return { images: [], text: 'ok' }
  })
  const c = empty('', 'Preflight')
  c.nodes = ['preflight', 'independent', 'uncertain'].map((text) => block('assistant', 0, 0, { text }))
  await save(c)
  for (const [i, expected] of ['failed', 'success', 'uncertain'].entries()) {
    await api.enqueue(crypto.randomUUID(), (await plan(c, c.nodes[i].id)).id)
    assert.equal((await settled()).state, expected)
    assert.equal((await api.runs(0)).paused, i === 2 ? 'gpt' : undefined)
  }
})

test('a missing or unreadable connection ticket does not pause GPT after reconnection', async (t) => {
  const calls: string[] = []
  const { save, plan, settled, ticket, connect } = await setupBridge(t, async ({ prompt }) => {
    calls.push(prompt)
    return { images: [], text: 'ok' }
  })
  const c = empty('', 'Offline')
  c.nodes = ['missing', 'invalid', 'online'].map((text) => block('assistant', 0, 0, { text }))
  await save(c)
  for (const [index, node] of c.nodes.slice(0, 2).entries()) {
    if (index === 0) await rm(ticket)
    else await writeFile(ticket, '{')
    await api.enqueue(crypto.randomUUID(), (await plan(c, node.id)).id)
    assert.equal((await settled()).state, 'failed')
    assert.equal((await api.runs(0)).paused, undefined)
  }
  await connect()
  await api.enqueue(crypto.randomUUID(), (await plan(c, c.nodes[2].id)).id)
  assert.equal((await settled()).state, 'success')
  assert.deepEqual(calls, ['online'])
})

test('a busy bridge refuses the request without blocking the next GPT job', async (t) => {
  let enter!: () => void
  let release!: () => void
  const entered = new Promise<void>((resolve) => {
    enter = resolve
  })
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const calls: string[] = []
  const { save, plan, settled, subscription } = await setupBridge(t, async ({ prompt }) => {
    calls.push(prompt)
    enter()
    await pending
    return { images: [], text: 'ok' }
  })
  const c = empty('', 'Busy')
  c.nodes = ['rejected', 'next'].map((text) => block('assistant', 0, 0, { text }))
  await save(c)
  const holder = subscription.generate({
    kind: 'assistant',
    model: 'live',
    effort: 'low',
    prompt: 'other client',
    images: [],
    count: 1,
    ratio: '1:1',
    quality: 'low',
  })
  try {
    await Promise.race([entered, holder])
    await api.enqueue(crypto.randomUUID(), (await plan(c, c.nodes[0].id)).id)
    assert.equal((await settled()).state, 'failed')
    assert.equal((await api.runs(0)).paused, undefined)
  } finally {
    release()
    await holder
  }
  await api.enqueue(crypto.randomUUID(), (await plan(c, c.nodes[1].id)).id)
  assert.equal((await settled()).state, 'success')
  assert.deepEqual(calls, ['other client', 'next'])
})
