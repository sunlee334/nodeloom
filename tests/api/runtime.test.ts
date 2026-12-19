import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { createApp } from '../../server/app.ts'
import { Problem } from '../../server/jobs.ts'
import type { Subscription } from '../../server/subscription.ts'
import type { Block, Canvas, Data, Workspace } from '../../shared/model.ts'
import type { RunFeed, RunView, StepState } from '../../shared/runtime.ts'

function latch() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { resolve, promise }
}
const uuid = () => crypto.randomUUID()
const block = (id: string, kind: Data['kind'], extra: Partial<Data> = {}): Block => ({
  id,
  type: 'block',
  position: { x: 0, y: 0 },
  data: { kind, title: id, text: id, model: 'fake', effort: 'low', ...extra },
})
function scene(nodes: Block[], connections: string[][] = []): Canvas {
  return {
    id: uuid(),
    name: 'Work',
    project: 'Lab',
    nodes,
    edges: connections.map(([source, target]) => ({ id: uuid(), source, target })),
  }
}
async function setup(t: TestContext, generate: Subscription['generate']) {
  const root = mkdtempSync(join(tmpdir(), 'runtime-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let base = ''
  async function open() {
    const server = createApp(root, { catalog: async () => ({ models: [] }), generate }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    base = 'http://127.0.0.1:' + address.port + '/api/'
    t.after(() => {
      server.closeAllConnections()
      server.close()
    })
    return () => {
      server.closeAllConnections()
      server.close()
    }
  }
  const close = await open()
  function request(path: string, payload?: unknown, method = 'POST', headers: Record<string, string> = {}) {
    return fetch(
      base + path,
      payload === undefined
        ? {}
        : {
            method,
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(payload),
          },
    )
  }
  async function json(path: string, body?: unknown, method?: string) {
    const response = await request(path, body, method)
    const data = await response.json()
    assert(response.ok, path + ' ' + JSON.stringify(data))
    return data
  }
  const feed = (): Promise<RunFeed> => json('runs')
  async function wait(id: string, state: StepState): Promise<RunView> {
    for (let n = 0; n < 250; n++) {
      const item = (await feed()).runs.find((r) => r.id === id)
      if (item?.state === state) return item
      await delay(10)
    }
    throw Error(state + ' ' + JSON.stringify((await feed()).runs[0]))
  }
  async function save(...canvases: Canvas[]) {
    const current = await request('workspace')
    const revision = current.headers.get('X-Workspace-Revision')!
    await current.json()
    const saved = await request(
      'workspace',
      { canvases, active: canvases[0].id, templates: [], cursor: 0 },
      'PUT',
      { 'X-Workspace-Revision': revision },
    )
    assert.equal(saved.status, 200, await saved.text())
  }
  const plan = async (canvas: Canvas) => ({
    id: uuid(),
    plan: (await json('plans', { canvas, options: { scope: 'all', ids: [], force: true } })).id,
  })
  async function start(canvas: Canvas) {
    const run = await plan(canvas)
    assert.equal((await request('runs', run)).status, 202)
    return run.id
  }
  return { root, close, open, request, json, save, plan, start, wait, feed }
}

test('approval binds ordered inputs and idempotent receipts survive changed inputs', async (t) => {
  let calls = 0
  const api = await setup(t, async () => {
    calls++
    return { text: 'ok', images: [] }
  })
  const c = scene(
    [block('p', 'prompt'), block('q', 'prompt'), block('a', 'assistant')],
    [
      ['p', 'a'],
      ['q', 'a'],
    ],
  )
  await api.save(c)
  const stale = await api.plan(c)
  c.edges.reverse()
  await api.save(c)
  assert.equal((await api.request('runs', stale)).status, 409)
  const attempt = await api.plan(c)
  const approvals = await Promise.all([api.request('runs', attempt), api.request('runs', attempt)])
  assert.deepEqual(
    approvals.map((r) => r.status),
    [202, 202],
  )
  assert.equal((await api.request('runs', { ...attempt, plan: stale.plan })).status, 409)
  assert.equal((await api.request('runs', { ...attempt, id: uuid() })).status, 409)
  await api.wait(attempt.id, 'success')
  assert.equal(calls, 1)
  const live: Workspace = await api.json('workspace')
  assert.equal(live.canvases[0].nodes[2].data.resultText, 'ok')
  assert.equal((await api.request('workspace', { ...live, cursor: undefined }, 'PUT')).status, 409)
  assert.equal((await api.request('workspace', live, 'PUT')).status, 409)
  assert.equal((await api.request('workspace', live, 'PUT', { 'X-Workspace-Revision': '1' })).status, 409)
})

test('edits and a more recent approval own the canvas and independent local branches keep moving', async (t) => {
  const gate = latch()
  let calls = 0
  const api = await setup(t, async () => {
    calls++
    if (calls === 1) await gate.promise
    return { images: [], text: String(calls) }
  })
  const a = scene([block('ai', 'assistant'), block('local', 'merge')])
  const b = scene([block('other', 'assistant')])
  await api.save(a, b)
  const first = await api.start(a)
  const next = await api.start(b)
  const latest = await api.start((await api.json('workspace')).canvases[0])
  await delay(50)
  const feed = await api.feed()
  assert.equal(feed.runs.find((r) => r.id === first)?.steps[1].state, 'success')
  assert.equal(calls, 1)
  b.nodes[0].data.text = 'changed'
  await api.save(a, b)
  gate.resolve()
  assert((await api.wait(first, 'success')).detached)
  assert((await api.wait(next, 'success')).detached)
  assert.equal((await api.wait(latest, 'success')).detached, false)
  const live: Workspace = await api.json('workspace')
  assert.equal(live.canvases[1].nodes[0].data.resultText, undefined)
  assert.notEqual(live.canvases[0].nodes[0].data.resultText, '1')
  await api.save(a, b)
  assert.deepEqual((await api.json('workspace')).canvases, live.canvases)
})

test('cancellation waits for a late dispatch without resuming descendants or losing history', async (t) => {
  const gate = latch()
  let calls = 0
  const api = await setup(t, async () => {
    calls++
    await gate.promise
    return { text: 'late', images: [] }
  })
  const c = scene([block('a', 'assistant'), block('b', 'assistant')], [['a', 'b']])
  await api.save(c)
  const id = await api.start(c)
  await api.wait(id, 'running')
  await api.json('runs/' + id + '/cancel', {})
  gate.resolve()
  await api.wait(id, 'stopped')
  await delay(35)
  assert.equal(calls, 1)
  assert.equal((await api.json('workspace')).canvases[0].nodes[0].data.resultText, undefined)
  assert.equal((await api.json('usage?canvas=' + c.id + '&node=a')).length, 1)
})

test('uncertainty pauses GPT and a delayed duplicate retry cannot spend another turn', async (t) => {
  let calls = 0
  const api = await setup(t, async () => {
    calls++
    throw new Problem(429, 'limit')
  })
  const c = scene([block('a', 'assistant'), block('b', 'assistant')])
  await api.save(c)
  const id = await api.start(c)
  const failure = await api.wait(id, 'uncertain')
  assert.equal((await api.feed()).paused, 'gpt')
  assert.equal(calls, 1)
  const confirm = { node: 'a', confirmed: true, retryToken: failure.steps[0].retryToken }
  const path = 'runs/' + id + '/retry'
  assert.equal((await api.request(path, { node: 'a' })).status, 400)
  await api.json(path, confirm)
  await api.wait(id, 'uncertain')
  assert.equal((await api.request(path, confirm)).status, 409)
  assert.equal(calls, 2)
})

test('selection survives reconnect, duplicate choice is idempotent, and only that branch waits', async (t) => {
  const image = (
    await sharp({ create: { width: 16, height: 20, channels: 3, background: 'red' } })
      .png()
      .toBuffer()
  ).toString('base64')
  const api = await setup(t, async () => ({ images: [image, image] }))
  const c = scene(
    [block('g', 'generate', { mode: 'select', count: 2 }), block('out', 'output'), block('local', 'merge')],
    [['g', 'out']],
  )
  await api.save(c)
  const id = await api.start(c)
  const paused = await api.wait(id, 'choosing')
  assert.equal(paused.steps[2].state, 'success')
  const [first, second] = paused.steps[0].candidates!
  api.close()
  await api.open()
  await api.wait(id, 'choosing')
  const choice = { node: 'g', asset: second }
  const path = 'runs/' + id + '/choose'
  await api.json(path, choice)
  await api.wait(id, 'success')
  await api.json(path, choice)
  assert.equal((await api.request(path, { node: 'g', asset: first })).status, 409)
  assert.equal((await api.json('workspace')).canvases[0].nodes[1].data.selected, second)
  const history = await api.json('history')
  assert.equal(history.recipes.length, 1)
  const edited = await api.json(
    'assets/' + second,
    { tags: ['홍길동'], folder: 'People', favorite: true },
    'PATCH',
  )
  assert.equal((await api.json('library?filter=favorites&search=홍길동')).items[0].id, edited.id)
  assert.equal((await api.json('library?search=PEOPLE')).total, 1)
  const thumb = await api.request('assets/' + second + '/thumb?size=small')
  assert.equal(thumb.status, 200)
  assert.equal(
    Buffer.from(await (await api.request('assets/' + second)).arrayBuffer()).toString('base64'),
    image,
  )
})

for (const phase of ['unsent', 'reserved', 'answered'] as const)
  test('restart from ' + phase + ' reconciles attempts before dispatch', async (t) => {
    let calls = 0
    const api = await setup(t, async () => {
      calls++
      return { images: [], text: 'ok' }
    })
    const c = scene([block('a', 'assistant')])
    await api.save(c)
    const id = await api.start(c)
    await api.wait(id, 'success')
    api.close()
    const db = new DatabaseSync(join(api.root, 'nodeloom.sqlite'))
    db.exec(`UPDATE executions SET state='running';
    UPDATE run_steps SET value=json_remove(json_set(value,'$.state','running'),'$.output');
    DELETE FROM run_events;`)
    db.prepare('UPDATE canvas_documents SET value=?').run(JSON.stringify(c))
    if (phase === 'unsent') db.exec('DELETE FROM jobs')
    if (phase === 'reserved') db.exec('UPDATE jobs SET reply=NULL')
    db.close()
    calls = 0
    await api.open()
    await api.wait(id, phase === 'reserved' ? 'uncertain' : 'success')
    assert.equal(calls, phase === 'unsent' ? 1 : 0)
    const actual = await api.json('workspace')
    assert.equal(actual.canvases[0].nodes[0].data.resultText, phase === 'reserved' ? undefined : 'ok')
  })

test('restart after parent commit invalidates a cached sample before resuming', async (t) => {
  const sent: string[] = []
  const api = await setup(t, async (request) => {
    sent.push(request.prompt)
    return { images: [], text: 'fresh' }
  })
  const c = scene(
    [block('a', 'assistant'), block('b', 'assistant', { sample: true, resultText: 'sample' })],
    [['a', 'b']],
  )
  await api.save(c)
  const plan = await api.json('plans', { canvas: c, options: { scope: 'all', ids: [] } })
  assert.equal(plan.count.requests, 2)
  const id = uuid()
  await api.json('runs', { id, plan: plan.id })
  await api.wait(id, 'success')
  assert.equal(sent.length, 2)
  api.close()
  const db = new DatabaseSync(join(api.root, 'nodeloom.sqlite'))
  const saved: Canvas = JSON.parse(String(db.prepare('SELECT value FROM canvas_documents').get()!.value))
  saved.nodes[1].data = { ...c.nodes[1].data, stale: true }
  db.prepare('UPDATE canvas_documents SET value=?').run(JSON.stringify(saved))
  db.exec(`UPDATE executions SET state='waiting';
     UPDATE run_steps SET value=json_remove(json_set(value,'$.state','waiting','$.attempts',json('[]')),'$.output') WHERE node='b';
     DELETE FROM attempts WHERE node='b';
     DELETE FROM jobs WHERE node='b';
     DELETE FROM run_events WHERE node='b';`)
  db.close()
  await api.open()
  await api.wait(id, 'success')
  assert.equal(sent.length, 3)
  assert.equal(sent[2], sent[1])
  assert.equal((await api.json('workspace')).canvases[0].nodes[1].data.resultText, 'fresh')
})
