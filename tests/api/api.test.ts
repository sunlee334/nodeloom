import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { get, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { createApp } from '../../server/app.ts'
import { api } from '../../src/api.ts'
import type { Asset } from '../../shared/model.ts'

const localFetch = globalThis.fetch
const job = { id: 'one', canvas: 'c', node: 'n', kind: 'generate', images: [], prompt: '푸른 바다' }
const png = (background: string) => sharp({ create: { width: 129, height: 137, channels: 4, background } }).png().toBuffer()

async function setup(t: TestContext, upstream?: (request: Request) => Promise<Response>, seed?: (db: DatabaseSync) => void) {
  const dir = await mkdtemp(join(tmpdir(), 'nodeloom-test-'))
  if (seed) {
    const db = new DatabaseSync(join(dir, 'nodeloom.sqlite'))
    seed(db)
    db.close()
  }
  const oldKey = process.env.OPENAI_API_KEY
  const key = 'test-key-never-send'
  if (upstream) process.env.OPENAI_API_KEY = key
  else delete process.env.OPENAI_API_KEY
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const req = new Request(url, options)
    assert.equal(new URL(req.url).origin, 'https://api.openai.com')
    assert.equal(req.headers.get('Authorization'), 'Bearer ' + key)
    if (!upstream) throw new Error('Unexpected external request')
    return upstream(req)
  })
  let server: Server
  let base = ''
  async function restart() {
    if (server) await new Promise(resolve => server.close(resolve))
    server = createApp(dir).listen(0, '127.0.0.1')
    await once(server, 'listening')
    base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  }
  await restart()
  t.after(async () => {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = oldKey
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  })
  const read = (path: string, init?: RequestInit) => localFetch(base + path, init)
  const json = async (path: string) => (await read('/api/' + path)).json()
  const send = (path: string, body: unknown, method = 'POST') =>
    read('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  async function upload(bytes: Buffer, sample = false): Promise<Asset> {
    const form = new FormData()
    if (sample) form.set('sample', 'true')
    form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), '바다.png')
    const res = await read('/api/assets', { method: 'POST', body: form })
    assert.equal(res.status, 200)
    return res.json()
  }
  return { restart, read, json, send, upload, base, dir }
}

test('local origin, rebinding, invalid input and no-key behavior', async t => {
  const { read, send, json, base } = await setup(t)
  assert.equal((await read('/api/workspace', { headers: { Origin: base } })).status, 200)
  for (const headers of [{ Origin: 'https://evil.invalid' }, { 'Sec-Fetch-Site': 'cross-site' }] as HeadersInit[])
    assert.equal((await read('/api/status', { headers })).status, 403)
  const response = await new Promise<number | undefined>((resolve, reject) => {
    get(base + '/api/status', { headers: { Host: 'evil.invalid' } }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject)
  })
  assert.equal(response, 403)
  assert.equal((await send('workspace', {}, 'PUT')).status, 400)
  assert.equal(await json('workspace'), null)
  assert.equal((await send('job', { ...job, count: 11 })).status, 400)
  assert.equal((await send('job', { ...job, model: 'unknown' })).status, 400)
  assert.equal((await send('job', { ...job, images: ['missing'] })).status, 404)
  const missingKey = await send('job', job)
  assert.equal(missingKey.status, 503)
  assert.match((await missingKey.json()).error, /OPENAI_API_KEY/)
  assert.equal((await json('status')).month, 0)
  assert.deepEqual(await json('usage?canvas=c&node=n'), [])
})

test('workspace reads distinguish explicit null from unreadable or malformed success responses', async t => {
  let response = Response.json(null)
  t.mock.method(globalThis, 'fetch', async () => response)
  assert.equal(await api.get(), null)
  for (const body of ['', '{"active":', 'false', '{}', '{"active":"gone","canvases":[],"templates":[]}']) {
    response = new Response(body)
    await assert.rejects(api.get(), 'unexpected workspace from ' + JSON.stringify(body))
  }
  response = Response.json(null)
  await response.text()
  await assert.rejects(api.get())
})

test('workspace reads preserve unfinished prompts while rejecting broken node records', async t => {
  const prompt = { id: 'n', position: { x: 0, y: 0 }, data: { kind: 'prompt', title: '', text: '@[removed]' } }
  const canvas = { id: 'c', name: 'draft', project: 'p', nodes: [prompt], edges: [] }
  const draft = { active: 'c', canvases: [canvas], templates: [] }
  t.mock.method(globalThis, 'fetch', async () => Response.json(draft))
  assert.deepEqual(await api.get(), draft)
  prompt.data.kind = 'unknown'
  await assert.rejects(api.get())
})

test('only one workspace initializer wins and a stale initializer cannot replace later edits', async t => {
  const { read, json, send } = await setup(t)
  const document = (id: string) => ({
    active: id, canvases: [{ id, name: id, project: 'p', nodes: [], edges: [] }], templates: [],
  })
  const create = (id: string) => read('/api/workspace', {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' },
    body: JSON.stringify(document(id)),
  })
  assert.equal(await json('workspace'), null)
  const attempts = await Promise.all([create('one'), create('two')])
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 412])
  assert.deepEqual(await json('workspace'), document(attempts[0].ok ? 'one' : 'two'))
  const current = await read('/api/workspace')
  const original = await current.json()
  const edited = await read('/api/workspace', {
    method: 'PUT', headers: {
      'Content-Type': 'application/json', 'X-Workspace-Revision': current.headers.get('X-Workspace-Revision')!,
    },
    body: JSON.stringify(document('edited')),
  })
  assert.ok(edited.ok)
  assert.equal((await send('workspace', original, 'PUT')).status, 409)
  assert.equal((await create('late')).status, 412)
  assert.deepEqual(await json('workspace'), document('edited'))
})

test('workspace, library metadata, exact originals and thumbnails survive restart', async t => {
  const { restart, read, send, json, upload } = await setup(t)
  const bytes = await png('#112233')
  const asset = await upload(bytes)
  assert.equal(asset.name, '바다')
  assert.equal((await upload(bytes)).id, asset.id)
  const changes = { name: '밤', folder: '하늘', tags: ['파랑'], favorite: true }
  const update = await send('assets/' + asset.id, { ...changes, url: '/injected' }, 'PATCH')
  assert.deepEqual(await update.json(), { ...asset, ...changes })
  const nodes = [{ id: 'n', position: { x: 2, y: -5 }, data: { kind: 'image', title: '해변', assetId: asset.id } }]
  const workspace = { active: 'c', canvases: [{ id: 'c', name: '바다', project: 'p', nodes, edges: [] }], templates: [] }
  assert.equal((await send('workspace', workspace, 'PUT')).status, 200)
  await restart()
  assert.deepEqual(await json('workspace'), workspace)
  assert.deepEqual(await json('assets'), [{ ...asset, ...changes }])
  assert.equal((await read(asset.thumb)).headers.get('content-type'), 'image/webp')
  const download = await read(asset.url + '/download')
  assert.match(download.headers.get('content-disposition')!, /attachment/)
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
  const spoof = new FormData()
  spoof.set('file', new Blob(['<svg/>'], { type: 'image/png' }), 'fake.png')
  assert.equal((await read('/api/assets', { method: 'POST', body: spoof })).status, 400)
})

test('character photo lookup returns only original hashes and dimensions in selection order', async t => {
  const bytes = await png('blue')
  const { upload, send, restart } = await setup(t, async () =>
    Response.json({ data: [{ b64_json: bytes.toString('base64') }] }),
  )
  const generated = (await (await send('job', job)).json()).assets[0]
  const copy = await upload(bytes)
  assert.notEqual(generated.id, copy.id)
  await restart()
  const lookup = (ids: string[]) => send('assets/character', { ids })
  const ids = [copy.id, generated.id]
  assert.deepEqual(await (await lookup(ids)).json(), ids.map(id => ({
    id, hash: copy.id, width: 129, height: 137,
  })))
  assert.equal((await lookup([copy.id])).status, 200)
  assert.equal((await lookup(Array(16).fill(copy.id))).status, 200)
  assert.equal((await lookup([])).status, 400)
  assert.equal((await lookup(Array(17).fill(copy.id))).status, 400)
  assert.equal((await lookup([copy.id, 'missing'])).status, 404)
})

test('only character generators reject a generated photo and its copy before provider dispatch', async t => {
  const bytes = await png('blue')
  let calls = 0
  const { upload, send, json } = await setup(t, async () => {
    calls++
    return Response.json({ data: [{ b64_json: bytes.toString('base64') }] })
  })
  const generated = (await (await send('job', job)).json()).assets[0]
  const copy = await upload(bytes)
  const other = await upload(await png('red'))
  const submit = (id: string, reference: string, character?: string, batch = false) => {
    const position = { x: 0, y: 0 }
    const nodes = [
      { id: 'source', position, data: { kind: 'image', title: 'Source', assetId: generated.id } },
      { id: 'ref', position, data: batch
        ? { kind: 'generate', title: 'Candidate', mode: 'all', batch: [generated.id, other.id] }
        : { kind: 'image', title: 'Reference', assetId: reference } },
      { id: 'p', position, data: { kind: 'prompt', title: 'Prompt' } },
      { id: job.node, position, data: { kind: 'generate', title: 'Edited', character } },
    ]
    const edges = [
      { id: 'a', source: 'source', target: 'p' }, { id: 'b', source: 'ref', target: 'p' },
      { id: 'c', source: 'p', target: job.node },
    ]
    const lane = batch ? { node: 'ref', asset: reference } : undefined
    const snapshot = { project: '', canvasName: 'Edited', graph: { nodes, edges }, lane }
    const images = [...new Set([generated.id, reference])]
    return send('job', { ...job, id, images, snapshot })
  }
  for (const photo of [copy.id, generated.id]) {
    const rejected = await submit('change', photo, 'change')
    assert.equal(rejected.status, 400)
    assert.equal((await rejected.json()).error, '서로 다른 사진을 선택하세요.')
  }
  assert.equal((await submit('bad', other.id, 'invalid')).status, 400)
  assert.equal((await submit('same-lane', generated.id, 'change', true)).status, 400)
  assert.equal(calls, 1)
  assert.equal((await submit('other-lane', other.id, 'change', true)).status, 200)
  assert.equal((await submit('change', other.id, 'change')).status, 200)
  assert.equal((await json('recipes/change')).graph.nodes.at(-1).data.character, 'change')
  assert.equal((await submit('ordinary', copy.id)).status, 200)
  assert.equal(calls, 4)
})

test('local 2× AI path preserves alpha and original across tile boundaries without API access', async t => {
  const { upload, send, read, json } = await setup(t)
  const source = await png('#4894da80')
  const original = await upload(source, true)
  assert.equal(original.sample, true)
  const snapshot = {
    project: '샘플', canvasName: '확대',
    graph: {
      nodes: [
        { id: 'i', position: { x: 0, y: 0 }, data: { kind: 'image', title: '원본', assetId: original.id } },
        { id: 'n', position: { x: 1, y: 2 }, data: { kind: 'upscale', title: '2×' } },
      ],
      edges: [{ id: 'e', source: 'i', target: 'n' }],
    },
  }
  const reply = await send('job', { ...job, kind: 'upscale', images: [original.id], snapshot })
  assert.equal(reply.status, 200)
  const { assets: [image], cost } = await reply.json()
  assert.equal(cost, 0)
  assert.notEqual(image.id, original.id)
  const result = sharp(await (await read(image.url)).arrayBuffer())
  const { width, height } = await result.metadata()
  assert.deepEqual([width, height], [258, 274])
  const channels = (await result.stats()).channels
  assert.equal(channels[3].min, 128)
  assert.ok(Math.abs(channels[2].mean - 218) < 4)
  assert.deepEqual(Buffer.from(await (await read(original.url)).arrayBuffer()), source)
  assert.equal((await json('assets')).length, 2)
  const [recipe] = (await json('history')).recipes
  assert.equal(recipe.job.model, 'ESRGAN Slim 2×')
  assert.equal(recipe.cost, 0)
  assert.deepEqual(recipe.job.images, [original.id])
  assert.deepEqual(recipe.outputs, [image.id])
  assert.deepEqual(await json('recipes/one'), snapshot)
})

test('combined references and 4 results incur one charge despite concurrent submission and replay', { timeout: 15000 }, async t => {
  const blue = await png('#0000ff')
  const red = await png('#ff0000')
  let ready!: (request: Request) => void
  const started = new Promise<Request>(resolve => { ready = resolve })
  let finish!: (response: Response) => void
  const result = new Promise<Response>(resolve => { finish = resolve })
  let calls = 0
  const { upload, send, json, restart, dir } = await setup(t, async req => {
    calls++
    ready(req)
    return result
  })
  const a = await upload(blue)
  const b = await upload(red)
  const original = join(dir, 'originals', b.id + '.png')
  const before = await stat(original)
  const snapshot = {
    project: '프로젝트', canvasName: '작업 중', lane: { node: 'r', asset: b.id },
    graph: {
      nodes: [
        { id: 'i', position: { x: 0, y: 1 }, data: { kind: 'image', title: '바다', assetId: a.id } },
        { id: 'r', position: { x: 0, y: 2 }, data: { kind: 'generate', title: '비공개', mode: 'all', batch: [a.id, b.id] } },
        { id: 'n', position: { x: 5, y: 2 }, data: { kind: 'generate', title: '시안' } },
      ],
      edges: [{ id: 'a', source: 'i', target: 'n' }, { id: 'b', source: 'r', target: 'n' }],
    },
  }
  const params = { ...job, images: [a.id, b.id, a.id], count: 4, ratio: '2:3', quality: 'high' }
  const batch = { ...params, snapshot }
  const first = send('job', batch)
  const request = await started
  const duplicate = await send('job', batch)
  const concurrent = await send('job', { ...batch, id: 'other' })
  const usage = { input_tokens: 250, input_tokens_details: { text_tokens: 50, image_tokens: 200 }, output_tokens: 4000 }
  finish(Response.json({ data: Array(4).fill({ b64_json: red.toString('base64') }), usage }))
  assert.equal(duplicate.status, 409)
  assert.equal(concurrent.status, 409)
  assert.match(request.url, /images\/edits$/)
  const form = await request.formData()
  const files = form.getAll('image[]') as File[]
  assert.deepEqual(await Promise.all(files.map(async file => Buffer.from(await file.arrayBuffer()))), [blue, red])
  assert.equal(form.get('n'), '4')
  assert.equal(form.get('size'), '1024x1536')
  assert.equal(form.get('quality'), 'high')
  assert.equal(form.get('input_fidelity'), null)
  assert.equal(form.get('snapshot'), null)
  assert.equal(form.get('prompt'), job.prompt)
  const reply = await (await first).json()
  assert.equal(reply.assets.length, 4)
  assert.equal(reply.cost, 0.12185)
  assert.equal((await stat(original)).ino, before.ino)
  await restart()
  assert.deepEqual(await (await send('job', batch)).json(), reply)
  assert.equal((await send('job', { ...batch, prompt: '대체' })).status, 409)
  assert.equal((await send('job', { ...batch, snapshot: { ...snapshot, project: '대체' } })).status, 409)
  assert.equal(calls, 1)
  const status = await json('status')
  assert.equal(status.month, 0.12185)
  assert.deepEqual(status.costs, { c: 0.12185 })
  const history = await json('usage?canvas=c&node=n')
  assert.equal(history.length, 1)
  assert.deepEqual(history[0].usage, usage)
  assert.deepEqual(history[0].assets, reply.assets.map((asset: Asset) => asset.id))
  assert.equal('snapshot' in history[0], false)
  assert.deepEqual(await json('history'), {
    recipes: [{
      job: { ...params, images: [a.id, b.id], model: status.imageModel },
      outputs: history[0].assets, cost: reply.cost, created: history[0].created, hasGraph: true,
      project: snapshot.project, canvasName: snapshot.canvasName,
    }],
    versions: [],
  })
  assert.deepEqual(await json('recipes/one'), snapshot)
})

test('generation without references, text and vision preserve unknown usage and charge cached tokens', async t => {
  const image = await png('#012345')
  const requests: Request[] = []
  const { upload, send, json, read } = await setup(t, async req => {
    requests.push(req)
    if (req.url.endsWith('/images/generations'))
      return Response.json({ data: [{ b64_json: image.toString('base64') }] })
    return Response.json({
      object: 'response', output: [{ type: 'message', content: [{ type: 'output_text', text: '어두운 하늘' }] }],
      usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 20 }, output_tokens: 10 },
    })
  })
  const source = await upload(image)
  const generated = await (await send('job', job)).json()
  assert.equal(generated.cost, undefined)
  assert.match(requests[0].url, /images\/generations$/)
  assert.equal((await json('usage?canvas=c&node=n'))[0].cost, null)
  for (const kind of ['analyze', 'assistant']) {
    const images = kind === 'analyze' ? [source.id] : []
    const result = await (await send('job', { ...job, id: kind, kind, images })).json()
    assert.equal(result.text, '어두운 하늘')
    assert.equal(result.cost, 0.0001065)
    const req = requests.at(-1)!
    assert.match(req.url, /responses$/)
    const { input, store } = await req.json()
    assert.equal(store, false)
    assert.equal(input[0].content.length, 1 + images.length)
    if (images.length) assert.equal(input[0].content[1].image_url, 'data:image/png;base64,' + image.toString('base64'))
  }
  const { recipes } = await json('history')
  assert.equal(recipes.length, 1)
  assert.equal(recipes[0].cost, null)
  assert.equal(recipes[0].hasGraph, false)
  assert.deepEqual(recipes[0].outputs, [generated.assets[0].id])
  assert.equal((await read('/api/recipes/one')).status, 404)
})

test('authentication and credit failures are distinct, redacted and never retried', async t => {
  let calls = 0
  const { send, json } = await setup(t, async () => {
    const auth = ++calls === 1
    return Response.json({ error: { code: auth ? 'invalid_api_key' : 'insufficient_quota', message: 'secret' } }, { status: auth ? 401 : 429 })
  })
  for (const status of [401, 402]) {
    const attempt = { ...job, id: String(status) }
    for (let n = 0; n < 2; n++) {
      const res = await send('job', attempt)
      assert.equal(res.status, status)
      assert.doesNotMatch(await res.text(), /secret|test-key/)
    }
  }
  assert.equal(calls, 2)
  assert.equal((await json('status')).month, 0)
})

test('opening a pre-history database preserves settings and output order without guessing a graph', async t => {
  const request = { ...job, images: ['source'], count: 2, model: 'archived-model' }
  const { json, read } = await setup(t, undefined, db => {
    db.exec(`CREATE TABLE jobs (
      id TEXT PRIMARY KEY, created INTEGER NOT NULL, canvas TEXT NOT NULL, node TEXT NOT NULL,
      request TEXT NOT NULL, rates TEXT, usage TEXT, cost REAL, reply TEXT, error TEXT, status INTEGER
    )`)
    db.prepare('INSERT INTO jobs(id, created, canvas, node, request, cost, reply) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('one', 123, 'c', 'n', JSON.stringify(request), 0.35, JSON.stringify({ assets: [{ id: 'b' }, { id: 'a' }] }))
  })
  assert.deepEqual(await json('history'), {
    recipes: [{ job: request, outputs: ['b', 'a'], created: 123, cost: 0.35, hasGraph: false }], versions: [],
  })
  assert.equal((await read('/api/recipes/one')).status, 404)
})

test('invalid paths fail before dispatch and a partial batch keeps only saved outputs after restart', async t => {
  const image = await png('#012345')
  let calls = 0
  const { send, json, restart, dir } = await setup(t, async () => {
    calls++
    return Response.json({ data: [{ b64_json: image.toString('base64') }, { b64_json: 'YmFk' }] })
  })
  const node = { id: 'n', position: { x: 5, y: 2 }, data: { kind: 'generate', title: '시안' } }
  const snapshot = { project: 'p', canvasName: 'c', graph: { nodes: [node], edges: [] } }
  for (const bad of [
    { ...snapshot, graph: { nodes: [], edges: [] } },
    { ...snapshot, graph: { nodes: [{ ...node, data: { kind: 'prompt', title: '' } }], edges: [] } },
    { ...snapshot, lane: { node: 'other', asset: 'missing' } },
  ]) assert.equal((await send('job', { ...job, snapshot: bad })).status, 400)
  const batch = { ...job, count: 2, snapshot }
  const db = new DatabaseSync(join(dir, 'nodeloom.sqlite'))
  db.exec("CREATE TRIGGER fail_snapshot BEFORE INSERT ON job_snapshots BEGIN SELECT RAISE(ABORT, 'test'); END")
  assert.equal((await send('job', batch)).status, 500)
  assert.equal(calls, 0)
  db.exec('DROP TRIGGER fail_snapshot')
  db.close()
  assert.equal((await send('job', batch)).status, 400)
  await restart()
  assert.equal((await send('job', batch)).status, 400)
  assert.equal(calls, 1)
  const [asset] = await json('assets')
  const { recipes } = await json('history')
  assert.equal(recipes.length, 1)
  assert.deepEqual(recipes[0].outputs, [asset.id])
  assert.deepEqual(await json('recipes/' + recipes[0].job.id), snapshot)
})

test('named versions are immutable, linked, validated, and separate from the live workspace', async t => {
  const { restart, read, json, send, upload } = await setup(t)
  const asset = await upload(await png('#334455'))
  const group = { id: 'g', position: { x: -30, y: 8 }, data: { kind: 'group', title: '실험' } }
  const prompt = {
    id: 'p', parentId: 'g', position: { x: 5, y: 2 }, type: 'block',
    data: { kind: 'prompt', title: '프롬프트', text: '여름바다' },
  }
  const result = {
    id: 'n', position: { x: 10, y: 20 }, type: 'block',
    data: { kind: 'generate', title: '시안', selected: asset.id, batch: [asset.id] },
  }
  const canvas = {
    id: 'c', name: '바다', project: '여름', nodes: [group, prompt, result],
    edges: [{ id: 'e', source: 'p', target: 'n' }], viewport: { x: 3, y: -1, zoom: 0.75 },
  }
  const first = { id: 'v1', name: '원안', canvas }
  assert.deepEqual(await json('history'), { recipes: [], versions: [] })
  for (const bad of [
    { ...first, name: ' ' },
    { ...first, parentId: 'v1' },
    { ...first, canvas: { ...canvas, nodes: [prompt, result] } },
    { ...first, canvas: { ...canvas, nodes: [...canvas.nodes, prompt] } },
    { ...first, canvas: { ...canvas, nodes: [group, prompt] } },
  ]) assert.equal((await send('versions', bad)).status, 400)
  assert.equal((await send('versions', { ...first, parentId: 'absent' })).status, 404)
  const saved = await (await send('versions', first)).json()
  assert.deepEqual(saved, {
    id: 'v1', name: '원안', canvasId: 'c', canvasName: '바다', project: '여름',
    created: saved.created, nodeCount: 3, edgeCount: 1, preview: asset.id,
  })
  const branch = { ...canvas, id: 'd', versionId: 'v1', name: '수정안' }
  const child = await (await send('versions', { id: 'v2', name: '다음 버전', canvas: branch })).json()
  assert.equal(child.parentId, 'v1')
  const live = { canvases: [{ ...canvas, nodes: [], edges: [] }], active: 'c', templates: [] }
  assert.equal((await send('workspace', live, 'PUT')).status, 200)
  await restart()
  assert.deepEqual(await (await send('versions', first)).json(), saved)
  assert.equal((await send('versions', { ...first, canvas: { ...canvas, name: '다른 제목' } })).status, 409)
  assert.deepEqual(await json('history'), { recipes: [], versions: [child, saved] })
  assert.deepEqual(await json('versions/v1'), canvas)
  assert.deepEqual(await json('versions/v2'), branch)
  assert.equal((await read('/api/versions/missing')).status, 404)
  assert.deepEqual(await json('workspace'), live)
})
