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
import { run } from '../../shared/graph/engine.ts'
import type { Block, Canvas, Data, Workspace } from '../../shared/model.ts'
import type { RunFeed, RunView, StepState } from '../../shared/runtime.ts'
import { api as client } from '../../src/api.ts'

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
  async function open(mode: 'queue' | 'direct' = 'queue') {
    const subscription = mode === 'queue' ? { catalog: async () => ({ models: [] }), generate } : undefined
    const server = createApp(root, subscription).listen(0, '127.0.0.1')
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
  return { root, close, open, request, json, save, plan, start, wait, feed, url: () => base }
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
  const revision = (await api.request('workspace')).headers.get('X-Workspace-Revision')!
  const putCursor = (cursor: string) =>
    api.request('workspace', live, 'PUT', {
      'X-Workspace-Revision': revision,
      'X-Workspace-Cursor': cursor,
    })
  assert.equal((await putCursor('-1')).status, 400)
  assert.equal((await putCursor('0')).status, 409)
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

test('a late result for a deleted canvas stays in history without changing a matching canvas', async (t) => {
  const gate = latch()
  const api = await setup(t, async () => {
    await gate.promise
    const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'blue' } })
      .png()
      .toBuffer()
    return { images: [bytes.toString('base64')] }
  })
  const original = scene([block('image', 'generate')])
  const copy = { ...original, id: uuid() }
  await api.save(original, copy)
  const run = await api.start(original)
  try {
    await api.wait(run, 'running')
    await api.save(copy)
  } finally {
    gate.resolve()
  }
  assert((await api.wait(run, 'success')).detached)
  await api.save(copy)
  const workspace: Workspace = await api.json('workspace')
  assert.equal(workspace.active, copy.id)
  assert.deepEqual(workspace.canvases, [copy])
  const [recipe] = (await api.json('history')).recipes
  assert.equal(recipe.job.canvas, original.id)
  assert.equal(recipe.outputs.length, 1)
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

test('a queued character guide checks the bytes of newly connected generator outputs', async (t) => {
  const bytes = await sharp({ create: { width: 16, height: 20, channels: 3, background: 'red' } })
    .png()
    .toBuffer()
  let calls = 0
  const api = await setup(t, async () => {
    calls++
    return { images: [bytes.toString('base64')] }
  })
  const c = scene(
    [
      block('a', 'generate'),
      block('b', 'generate', { character: 'create' }),
      block('guide', 'generate', { character: 'guide' }),
    ],
    [
      ['a', 'b'],
      ['a', 'guide'],
      ['b', 'guide'],
    ],
  )
  await api.save(c)
  const failed = await api.wait(await api.start(c), 'failed')
  assert.match(failed.steps.find((step) => step.id === 'guide')?.error ?? '', /서로 다른 사진/)
  assert.equal(calls, 2)
  const [latest] = (await api.json('history')).recipes
  const saved = await api.json('recipes/' + latest.job.id)
  assert.equal(saved.graph.nodes.at(-1).data.character, 'create')
})

test('a reference analysis rejects duplicate images after rewiring before asking for a description', async (t) => {
  const bytes = await sharp({ create: { width: 16, height: 20, channels: 3, background: 'blue' } })
    .png()
    .toBuffer()
  let analyses = 0
  const api = await setup(t, async (request) => {
    if (request.kind === 'analyze') {
      analyses++
      return { images: [], text: 'Unexpected analysis' }
    }
    return { images: [bytes.toString('base64')] }
  })
  const c = scene(
    [block('front', 'generate'), block('copy', 'generate'), block('traits', 'analyze', { character: 'reference' })],
    [['front', 'copy'], ['front', 'traits'], ['copy', 'traits']],
  )
  await api.save(c)
  const failed = await api.wait(await api.start(c), 'failed')
  assert.match(failed.steps.find((step) => step.id === 'traits')?.error ?? '', /서로 다른 사진/)
  assert.equal(analyses, 0)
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

test('a lost workspace response only permits newer edits from the same writer', async (t) => {
  const api = await setup(t, async () => assert.fail('local edit'))
  await api.save(scene([]))
  const original: Workspace = await api.json('workspace')
  const writer = uuid()
  const write = (name: string, revision: string, owner: string, sequence: number) =>
    api.request('workspace', { ...original, canvases: [{ ...original.canvases[0], name }] }, 'PUT', {
      'X-Workspace-Revision': revision,
      'X-Workspace-Writer': owner,
      'X-Workspace-Sequence': String(sequence),
    })
  assert.equal((await write('first', '1', writer, 1)).status, 200)
  api.close()
  await api.open()
  assert.equal((await write('stale tab', '1', uuid(), 2)).status, 409)
  assert.equal((await write('repeated', '1', writer, 1)).status, 409)
  assert.equal((await write('newer', '1', writer, 3)).status, 200)
  assert.equal((await write('late', '1', writer, 2)).status, 409)
  assert.equal((await write('newest', '1', writer, 4)).status, 200)
  assert.equal((await write('other tab', '4', uuid(), 1)).status, 200)
  assert.equal((await write('unrelated', '1', writer, 5)).status, 409)
  assert.equal((await api.json('workspace')).canvases[0].name, 'other tab')
})

test('workspaces, templates, versions and plans reject the same broken graphs', async (t) => {
  const api = await setup(t, async () => assert.fail('no dispatch'))
  const a = block('a', 'assistant')
  const b = block('b', 'assistant')
  const c = scene([a, b], [['a', 'b']])
  await api.save(c)
  const response = await api.request('workspace')
  const saved: Workspace = await response.json()
  const headers = { 'X-Workspace-Revision': response.headers.get('X-Workspace-Revision')! }
  const options = { scope: 'all', ids: [] }
  const [edge] = c.edges
  for (const graph of [
    { ...c, nodes: [a, b, a] },
    { ...c, edges: [edge, edge] },
    { ...c, edges: [{ ...edge, source: 'missing' }] },
    { ...c, edges: [edge, { id: 'back', source: b.id, target: a.id }] },
  ]) {
    for (const body of [
      { ...saved, canvases: [graph] },
      { ...saved, templates: [graph] },
    ])
      assert.equal((await api.request('workspace', body, 'PUT', headers)).status, 400)
    assert.equal((await api.request('versions', { id: uuid(), name: 'v', canvas: graph })).status, 400)
    assert.equal((await api.request('plans', { source: graph, effective: [], options })).status, 400)
    assert.equal((await api.request('plans', { canvas: graph, options })).status, 400)
  }
  assert.deepEqual(await api.json('workspace'), saved)
  assert.deepEqual((await api.json('history')).versions, [])
  assert.equal((await api.request('plans', { canvas: c, options })).status, 200)
})

test('invalid execution selections and incompatible inputs are client errors', async (t) => {
  const api = await setup(t, async () => assert.fail('no dispatch'))
  const canvas = scene([block('a', 'assistant')])
  const options = { scope: 'node', ids: ['absent'] }
  assert.equal((await api.request('plans', { canvas, options })).status, 400)
  const invalid = scene([block('i', 'image'), block('a', 'assistant')], [['i', 'a']])
  const review = await api.request('plans', { canvas: invalid, options: { scope: 'all', ids: [] } })
  assert.equal(review.status, 400)
})

test('direct saves allow a local merge at the edit limit but reject one extra input byte', async (t) => {
  const api = await setup(t, async () => assert.fail('local merge'))
  api.close()
  await api.open('direct')
  const text = '한글'.repeat(5000)
  const note = block('n', 'note', { text: '' })
  const c = scene([block('p', 'prompt', { text }), block('m', 'merge', { text: '' }), note], [['p', 'm']])
  const w = { active: c.id, canvases: [c], templates: [], cursor: 0 }
  note.data.text = 'x'.repeat(16 * 1024 ** 2 - Buffer.byteLength(JSON.stringify(w)))
  const initial = await api.request('workspace', w, 'PUT')
  assert.equal(initial.status, 200)
  await initial.body?.cancel()
  await run(
    c,
    { scope: 'all', ids: [] },
    {
      signal: new AbortController().signal,
      phase() {},
      patch: (id, part) => Object.assign(c.nodes.find((node) => node.id === id)!.data, part),
      job: async () => assert.fail('local merge'),
      choose: async () => assert.fail('no choice'),
    },
  )
  assert.equal(c.nodes[1].data.resultText?.length, text.length)
  const put = (response: Response) =>
    api.request('workspace', w, 'PUT', {
      'X-Workspace-Revision': response.headers.get('X-Workspace-Revision')!,
    })
  c.name = 'Done'
  const edited = await put(initial)
  assert.equal(edited.status, 200)
  await edited.body?.cancel()
  const version = { id: uuid(), name: '병합'.repeat(256), canvas: c }
  const created = await api.request('versions', version)
  assert.equal(created.status, 200)
  const restored: Canvas = await api.json('versions/' + version.id)
  assert.equal(restored.nodes[1].data.resultText, text)
  assert.equal(restored.nodes[2].data.text?.length, note.data.text.length)
  c.name += '!'
  assert.equal((await put(edited)).status, 413)
  c.name = 'Done'
  note.data.signature = 'not a run result'
  assert.equal((await put(edited)).status, 413)
  note.data.signature = 'x'.repeat(2048)
  const nextVersion = () => api.request('versions', { ...version, id: uuid() })
  assert.equal((await nextVersion()).status, 413)
  note.data.text = ''
  delete note.data.signature
  c.nodes[1].data.resultText = 'x'.repeat(16 * 1024 ** 2)
  assert.equal((await put(edited)).status, 413)
  assert.equal((await nextVersion()).status, 413)
  assert.equal((await api.json('history')).versions.length, 1)
  const saved = (await api.json('workspace')).canvases[0]
  assert.equal(saved.name, 'Done')
  assert.equal(saved.nodes[1].data.resultText, text)
})

test('a full direct document without a run cursor survives the first browser save', async (t) => {
  const api = await setup(t, async () => assert.fail('no job'))
  api.close()
  await api.open('direct')
  const c = scene([block('n', 'note', { text: '' })])
  const w = { active: c.id, canvases: [c], templates: [] }
  c.nodes[0].data.text = 'x'.repeat(16 * 1024 ** 2 - Buffer.byteLength(JSON.stringify(w)))
  const initial = await api.request('workspace', w, 'PUT')
  assert.equal(initial.status, 200)
  await initial.body?.cancel()
  const local = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) =>
    local(new URL(url, api.url()), init),
  )
  const opened = (await client.get())!
  assert.equal(opened.cursor, undefined)
  opened.canvases[0].name = 'Done'
  await client.save(opened)
  assert.equal((await client.get())!.canvases[0].name, 'Done')
})

test('a large rename from an older cursor retains the latest queued answer', async (t) => {
  let calls = 0
  const api = await setup(t, async () => ({ text: (calls++ ? 'B' : 'A').repeat(31900), images: [] }))
  const c = scene([block('a', 'assistant')])
  await api.save(c, scene([block('n', 'note', { text: 'x'.repeat(16_755_000) })]))
  await api.wait(await api.start(c), 'success')
  const response = await api.request('workspace')
  const older: Workspace = await response.json()
  assert.ok(Buffer.byteLength(JSON.stringify(older)) > 16 * 1024 ** 2)
  await api.wait(await api.start(older.canvases[0]), 'success')
  older.canvases[0].name = 'Done'
  const edited = await api.request('workspace', older, 'PUT', {
    'X-Workspace-Revision': response.headers.get('X-Workspace-Revision')!,
  })
  assert.equal(edited.status, 200)
  const saved = (await api.json('workspace')).canvases[0]
  assert.equal(saved.name, 'Done')
  assert.equal(saved.nodes[0].data.resultText, 'B'.repeat(31900))
  assert.equal(calls, 2)
})

test('provider switches preserve the shared document and expose the old API snapshot separately', async (t) => {
  const api = await setup(t, async () => assert.fail('local edit'))
  const current = scene([])
  await api.save(current)
  api.close()
  const old = scene([])
  const legacy = { active: old.id, canvases: [old], templates: [] }
  const db = new DatabaseSync(join(api.root, 'nodeloom.sqlite'))
  db.prepare('INSERT INTO workspace VALUES(1,?)').run(JSON.stringify(legacy))
  db.close()
  const close = await api.open('direct')
  const response = await api.request('workspace')
  const opened: Workspace = await response.json()
  assert.equal(opened.active, current.id)
  assert.equal(response.headers.get('X-Execution-Mode'), 'direct')
  assert.deepEqual(await api.json('workspace/previous'), legacy)
  opened.canvases[0].name = 'edited via API'
  const update = () =>
    api.request('workspace', opened, 'PUT', {
      'X-Workspace-Revision': response.headers.get('X-Workspace-Revision')!,
    })
  assert.equal((await update()).status, 200)
  assert.equal((await update()).status, 409)
  assert.equal((await api.request('workspace', legacy, 'PUT')).status, 409)
  close()
  await api.open()
  assert.equal((await api.json('workspace')).canvases[0].name, 'edited via API')
  assert.deepEqual(await api.json('workspace/previous'), legacy)
})

for (const [from, to] of [
  ['queue', 'direct'],
  ['direct', 'direct'],
  ['direct', 'queue'],
] as const) {
  test(`an older ${from} tab saving in ${to} mode preserves intervening queue results`, async (t) => {
    const api = await setup(t, async () => ({ text: 'finished', images: [] }))
    const c = scene([block('assistant', 'assistant')])
    await api.save(c)
    api.close()
    const closeTabServer = await api.open(from)
    const local = globalThis.fetch
    t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) =>
      local(new URL(url, api.url()), init),
    )
    const tab = await client.get()
    assert(tab)
    assert.equal(client.runtime(), from === 'queue')
    closeTabServer()
    const closeQueue = await api.open()
    await api.wait(await api.start(c), 'success')
    const cursor = (await api.feed()).cursor
    closeQueue()
    await api.open(to)
    tab.canvases[0].name = 'renamed'
    await client.save(tab)
    const current: Workspace = await api.json('workspace')
    assert.equal(current.canvases[0].name, 'renamed')
    assert.equal(current.canvases[0].nodes[0].data.resultText, 'finished')
    assert.equal(current.cursor, cursor)
  })
}

test('a detached answer remains in node history after the recent queue rolls over', async (t) => {
  const pending = latch()
  const started = latch()
  const api = await setup(t, async () => {
    started.resolve()
    await pending.promise
    return { text: 'answer to previous prompt', images: [] }
  })
  const c = scene([block('assistant', 'assistant')])
  const local = scene([block('only', 'merge')])
  await api.save(c, local)
  const run = await api.start(c)
  await started.promise
  c.nodes[0].data.text = 'different prompt'
  await api.save(c, local)
  pending.resolve()
  assert((await api.wait(run, 'success')).detached)
  for (let i = 0; i < 25; i++)
    await api.wait(await api.start((await api.json('workspace')).canvases[1]), 'success')
  assert(!(await api.feed()).runs.some((r) => r.id === run))
  const history = await api.json('usage?canvas=' + c.id + '&node=assistant')
  assert.equal(history[0].text, 'answer to previous prompt')
})
