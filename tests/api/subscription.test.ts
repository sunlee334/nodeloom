import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { bridge } from '../../bridge/service.ts'
import { createApp } from '../../server/app.ts'
import { chatGPT } from '../../server/subscription.ts'
import { connectionFile, type SubscriptionRequest } from '../../shared/chatgpt.ts'
import { run } from '../../shared/graph/engine.ts'
import { block, empty, wire } from '../../src/canvas/graph.ts'
import { restoreGraph } from '../../src/studio/recipes.ts'

const catalog = [
  {
    id: 'gpt-one',
    label: 'Test',
    isDefault: true,
    vision: true,
    efforts: ['low', 'high'],
    defaultEffort: 'low',
  },
]
const job = {
  id: 'make',
  canvas: 'c',
  node: 'n',
  kind: 'generate',
  model: 'gpt-one',
  effort: 'high',
  prompt: 'seaside',
  images: [],
}
const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'nodeloom-chatgpt-'))
  const ticket = join(dir, connectionFile)
  const token = randomUUID()
  const servers: Server[] = []
  const calls: SubscriptionRequest[] = []
  const bytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'blue' } })
    .png()
    .toBuffer()
  const old = { key: process.env.OPENAI_API_KEY, host: process.env.NODELOOM_CHATGPT_HOST }
  process.env.OPENAI_API_KEY = 'test-key-must-never-be-used'
  delete process.env.NODELOOM_CHATGPT_HOST
  const local = fetch
  const attempts: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const origin = new URL(new Request(url, options).url).origin
    attempts.push(origin)
    if (origin !== helper) throw new Error('Non-helper call blocked')
    return local(url, options)
  })
  t.after(async () => {
    if (old.key === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = old.key
    if (old.host !== undefined) process.env.NODELOOM_CHATGPT_HOST = old.host
    for (const server of servers) {
      server.closeAllConnections()
      server.close()
    }
    await rm(dir, { recursive: true, force: true })
    assert.deepEqual([...new Set(attempts.filter((origin) => origin !== helper))], [])
  })
  async function listen(server: Server) {
    servers.push(server)
    await once(server, 'listening')
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  }
  const helper = await listen(
    bridge(token, {
      catalog: async () => catalog,
      generate: async (request) => {
        calls.push(request)
        return request.kind === 'generate'
          ? { images: [bytes.toString('base64')] }
          : { text: 'done', images: [] }
      },
    }).listen(0, '127.0.0.1'),
  )
  await writeFile(ticket, JSON.stringify({ token, port: Number(new URL(helper).port) }))
  const url = await listen(createApp(dir, chatGPT(dir)).listen(0, '127.0.0.1'))
  const api = (path: string, init?: RequestInit) => local(url + '/api/' + path, init)
  const send = (body: unknown) => api('job', post(body))
  return {
    api,
    send,
    calls,
    bytes,
    ticket,
    token,
    helper: (path: string, init?: RequestInit) => local(helper + path, init),
  }
}

test('subscription requests preserve ordered inputs and reasoning effort through history, replay and restore', async (t) => {
  const { api, send, calls, bytes } = await setup(t)
  const status = await (await api('status')).json()
  assert.deepEqual(status.chatgpt.models, catalog)
  assert.equal(status.key, false)
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'ref.png')
  const image = await (await api('assets', { method: 'POST', body: form })).json()
  const task = { ...job, images: [image.id], quality: 'high', ratio: '3:2' }
  const response = await send(task)
  assert.equal(response.status, 200)
  const reply = await response.json()
  assert.equal(reply.assets.length, 1)
  assert.deepEqual(calls, [
    {
      kind: 'generate',
      model: job.model,
      effort: job.effort,
      prompt: job.prompt,
      images: ['data:image/png;base64,' + bytes.toString('base64')],
      ratio: '3:2',
      quality: 'high',
      count: 1,
    },
  ])
  assert.deepEqual(await (await send(task)).json(), reply)
  assert.equal((await send({ ...task, effort: 'low' })).status, 409)
  assert.equal(calls.length, 1)
  const [usage] = await (await api('usage?canvas=c&node=n')).json()
  assert.deepEqual(
    [usage.cost, usage.rates, usage.effort, usage.usage.provider],
    [null, null, 'high', 'chatgpt'],
  )
  const { recipes } = await (await api('history')).json()
  const graph = restoreGraph(recipes[0], reply.assets[0].id)
  assert.deepEqual(graph.nodes.find((node) => node.id === job.node)?.data.gpt, {
    model: job.model,
    effort: 'high',
  })
  const analysis = await send({ ...task, id: 'read', kind: 'analyze', effort: 'low' })
  assert.equal((await analysis.json()).text, 'done')
  assert.equal(calls[1].effort, 'low')
  assert.deepEqual(calls[1].images, calls[0].images)
  assert.equal((await send({ ...job, id: 'assist', kind: 'assistant' })).status, 200)
  assert.equal(calls[2].kind, 'assistant')
  assert.deepEqual(calls[2].images, [])
})

test('missing helper or effort fails closed even with an API key configured', async (t) => {
  const { api, send, calls, ticket } = await setup(t)
  assert.equal((await send({ ...job, effort: undefined })).status, 400)
  assert.equal((await send({ ...job, model: undefined })).status, 400)
  await rm(ticket)
  const { chatgpt, key } = await (await api('status')).json()
  assert.deepEqual(chatgpt.models, [])
  assert.ok(chatgpt.error)
  assert.equal(key, false)
  assert.equal((await send(job)).status, 503)
  assert.deepEqual(calls, [])
})

test('the Mac helper rejects browsers, invalid credentials and unexpected request fields', async (t) => {
  const { helper, token, calls } = await setup(t)
  const Authorization = 'Bearer ' + token
  assert.equal((await helper('/models')).status, 403)
  assert.equal(
    (await helper('/models', { headers: { Authorization: 'Bearer ' + randomUUID() } })).status,
    403,
  )
  assert.equal(
    (await helper('/models', { headers: { Authorization, Origin: 'http://localhost' } })).status,
    403,
  )
  const options = post({
    kind: 'assistant',
    prompt: 'p',
    model: job.model,
    effort: 'high',
    images: [],
    ratio: '1:1',
    quality: 'medium',
    count: 1,
    cwd: '/',
  })
  assert.equal(
    (await helper('/run', { ...options, headers: { ...options.headers, Authorization } })).status,
    400,
  )
  assert.deepEqual(calls, [])
})

test('an ad cannot use a generated portrait and its reuploaded bytes as different originals', async (t) => {
  const { api, send, calls, bytes } = await setup(t)
  const generated = (await (await send(job)).json()).assets[0]
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'copy.png')
  const uploaded = await (await api('assets', { method: 'POST', body: form })).json()
  assert.notEqual(generated.id, uploaded.id)
  const position = { x: 0, y: 0 }
  const nodes = [
    { id: 'person', position, data: { kind: 'image', title: 'Face', role: '인물', assetId: generated.id } },
    { id: 'item', position, data: { kind: 'image', title: 'Product', role: '제품', assetId: uploaded.id } },
    { id: job.node, position, data: { kind: 'generate', title: 'Ad', campaign: true } },
  ]
  const edges = ['person', 'item'].map((source) => ({ id: source, source, target: job.node }))
  const snapshot = { project: '', canvasName: 'Ad', graph: { nodes, edges } }
  const response = await send({ ...job, id: 'ad', images: [generated.id, uploaded.id], snapshot })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /서로 다른 원본/)
  assert.equal(calls.length, 1)
})

test('ad review checks original bytes before dispatch without restricting ordinary analysis', async (t) => {
  const { api, send, calls, bytes } = await setup(t)
  const generated = (await (await send(job)).json()).assets[0]
  async function upload(bytes: Buffer) {
    const form = new FormData()
    form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'ref.png')
    return (await (await api('assets', { method: 'POST', body: form })).json()).id
  }
  const copy = await upload(bytes)
  assert.notEqual(generated.id, copy)
  const photo = (role: string, assetId: string) => block('image', 0, 0, { role, assetId })
  const color = (background: string) =>
    sharp({ create: { width: 8, height: 8, channels: 3, background } })
      .png()
      .toBuffer()
  const person = photo('인물', generated.id)
  const product = photo('제품', copy)
  const draft = photo('시안', await upload(await color('red')))
  const review = block('analyze', 0, 0, {
    campaign: true,
    title: '광고 검수',
    model: job.model,
    effort: job.effort,
    text: `광고 시안 @[${draft.id}]을 검수하세요. @[${person.id}]와 @[${product.id}]을 비교하세요.`,
  })
  const photos = [person, product, draft]
  const canvas = {
    ...empty('', 'Ad'),
    nodes: [...photos, review],
    edges: photos.map((n) => wire(n, review.id)),
  }
  const analyze = () =>
    run(
      canvas,
      { scope: 'node', ids: [review.id] },
      {
        signal: new AbortController().signal,
        phase() {},
        patch() {},
        choose: async () => assert.fail(),
        job: async (request) => {
          const response = await send(request)
          const result = await response.json()
          if (!response.ok) throw new Error(result.error)
          return result
        },
      },
    )
  await assert.rejects(analyze(), /서로 다른 원본/)
  delete review.data.campaign
  await assert.rejects(analyze(), /서로 다른 원본/)
  assert.equal(calls.length, 1)
  review.data.text = '두 사진을 비교하세요.'
  await analyze()
  assert.equal(calls.length, 2)
  review.data.campaign = true
  review.data.title = '분석'
  await assert.rejects(analyze(), /서로 다른 원본/)
  product.data.role = '배경'
  await assert.rejects(analyze(), /제품/)
  product.data.role = '제품'
  product.data.assetId = await upload(await color('green'))
  const mismatched = await send({
    ...job,
    id: 'mismatched',
    node: review.id,
    kind: 'analyze',
    images: [generated.id, copy, draft.data.assetId],
    snapshot: { project: '', canvasName: canvas.name, graph: canvas },
  })
  assert.equal(mismatched.status, 400)
  assert.match((await mismatched.json()).error, /입력 이미지/)
  await analyze()
  assert.equal(calls.length, 3)
})
