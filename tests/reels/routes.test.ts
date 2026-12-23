import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from '../../server/app.ts'
import { PreparationFailed, type ReelEngines } from '../../server/reels/engines.ts'
import { inspect } from '../../server/reels/media.ts'
import { traits, type ReelDraft, type ReelMedia, type ReelPlan, type ReelRun } from '../../shared/reels.ts'
import { sampleVideo } from './fixtures.ts'

async function setup(t: TestContext, engines: ReelEngines) {
  const dir = await mkdtemp(join(tmpdir(), 'nl-reels-'))
  let server: Server
  let base = ''
  async function restart() {
    if (server) await new Promise((resolve) => server.close(resolve))
    server = createApp(dir, undefined, engines).listen(0, '127.0.0.1')
    await once(server, 'listening')
    base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api'
  }
  await restart()
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    await rm(dir, { recursive: true, force: true, maxRetries: 2 })
  })
  const get = (path = '') => fetch(base + '/reels' + path)
  const post = (path: string, value: unknown = {}) =>
    fetch(base + '/reels' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(value),
    })
  async function upload(name: string, data: Buffer, image = false) {
    const form = new FormData()
    if (!image) form.append('kind', 'video')
    form.append('file', new Blob([new Uint8Array(data)]), name)
    return fetch(base + (image ? '/assets' : '/reels/media'), { method: 'POST', body: form })
  }
  const video = sampleVideo()
  const source = await upload('춤.mp4', video)
  assert.equal(source.status, 200, source.ok ? '' : await source.text())
  const media: ReelMedia = await source.json()
  const img = await upload('original.webp', await readFile('public/examples/model.webp'), true)
  const faceId = (await img.json()).id
  const draft: ReelDraft = {
    engine: 'fal',
    mode: 'motion',
    faceId,
    bodyId: faceId,
    appearance: '붉은 머리',
    preserve: [...traits],
    prompt: '노을',
    mediaId: media.id,
    startMs: 500,
    endMs: 3500,
  }
  const review = async (data = draft): Promise<ReelPlan> => {
    const response = await post('/plans', data)
    assert.equal(response.status, 200, response.ok ? '' : await response.text())
    return response.json()
  }
  const approve = (id: string) => post('/plans/' + id + '/approve', { approved: true })
  const refresh = (id: string) => post('/runs/' + id + '/refresh')
  return { dir, get, post, upload, review, restart, approve, refresh, draft, media, video }
}

test('review is local, immutable and single-use through concurrent approvals and a restart', async (t) => {
  let sent = 0,
    polls = 0
  let entered!: () => void, release!: () => void
  const start = new Promise<void>((resolve) => {
    entered = resolve
  })
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let submitted: ReelPlan | undefined
  let cut: Awaited<ReturnType<typeof inspect>> | undefined
  const engines: ReelEngines = {
    available: () => ({ fal: ['motion', 'style', 'replace'], local: [] }),
    async submit(plan, files) {
      ++sent
      submitted = plan
      cut = await inspect(files.video, 'video')
      entered()
      await wait
      return 'receipt'
    },
    async poll(_plan, id, output) {
      assert.equal(id, 'receipt')
      ++polls
      if (polls === 1) throw new Error('provider secret')
      if (polls === 2) return 'pending'
      await writeFile(output, video)
      return 'done'
    },
  }
  const { get, post, review, approve, refresh, restart, video, draft, media, dir } = await setup(t, engines)
  assert.equal(media.name, '춤.mp4')
  for (const mode of ['style', 'replace'] as const) {
    const plan = await review({ ...draft, mode })
    assert.match(plan.instruction, /@Video1/)
    assert.match(plan.model, mode === 'style' ? /reference$/ : /edit$/)
  }
  const plan = await review()
  assert.equal(plan.costMillis, 378)
  assert.match(plan.instruction, /붉은 머리/)
  assert.match(plan.instruction, /노을/)
  assert.equal(
    (await post('/plans/' + plan.id + '/approve', { approved: true, bodyId: 'different' })).status,
    400,
  )
  assert.equal((await post('/plans/' + plan.id + '/approve', { approved: false })).status, 400)
  assert.equal(sent, 0)
  const initial = approve(plan.id)
  try {
    await Promise.race([
      start,
      initial.then(async (res) => {
        throw new Error('Approval returned before provider invocation: ' + res.status)
      }),
    ])
    const duplicate = await approve(plan.id)
    assert.equal((await duplicate.json()).state, 'submitting')
    assert.deepEqual(submitted, plan)
    assert.equal(cut?.hasAudio, false)
    assert.equal(cut?.durationMs, 3000)
  } finally {
    release()
  }
  assert.equal((await (await initial).json()).state, 'pending')
  const expiring = await review()
  await restart()
  assert.equal((await approve(expiring.id)).status, 409)
  assert.equal((await (await approve(plan.id)).json()).requestId, 'receipt')
  const retry = await refresh(plan.id)
  assert.equal(retry.status, 502)
  assert.doesNotMatch(await retry.text(), /secret/)
  assert.equal((await (await refresh(plan.id)).json()).state, 'pending')
  await Promise.all([refresh(plan.id), refresh(plan.id)])
  const result: ReelRun = await (await refresh(plan.id)).json()
  assert.equal(result.state, 'done')
  assert.equal(polls, 3)
  assert.equal(sent, 1)
  const file = '/media/' + result.result!.id
  assert.deepEqual(await (await get(file)).arrayBuffer(), await (await get(file + '/download')).arrayBuffer())
  assert.equal((await (await get()).json()).media.length, 2)
  assert.ok(!(await readdir(join(dir, 'reels'))).some((f) => f.startsWith('.stage-')))
})

test('an absent receipt stays uncertain across restart without exposing a provider secret or paying again', async (t) => {
  let calls = 0
  const { get, review, approve, refresh, restart, dir } = await setup(t, {
    available: () => ({ local: [], fal: ['motion'] }),
    async submit() {
      calls++
      throw new Error('provider secret')
    },
    async poll() {
      throw new Error('never poll without a receipt')
    },
  })
  const plan = await review()
  assert.equal((await (await approve(plan.id)).json()).state, 'uncertain')
  const interrupted = { ...plan, id: crypto.randomUUID(), state: 'submitting', created: 1 }
  const db = new DatabaseSync(join(dir, 'nodeloom.sqlite'))
  db.prepare('INSERT INTO reel_runs VALUES(?,?)').run(interrupted.id, JSON.stringify(interrupted))
  db.close()
  await restart()
  for (const id of [plan.id, interrupted.id]) {
    assert.equal((await (await approve(id)).json()).state, 'uncertain')
    assert.equal((await (await refresh(id)).json()).state, 'uncertain')
  }
  assert.equal(calls, 1)
  assert.doesNotMatch(await (await get()).text(), /secret/)
})

test('reject invalid files, generation times and edits while allowing free local export without a key', async (t) => {
  const { draft, review, approve, post, upload, media, get } = await setup(t, {
    available: () => ({ local: [], fal: [] }),
    async submit() {
      throw new Error()
    },
    async poll() {
      throw new Error()
    },
  })
  assert.equal((await upload('bad.mp4', Buffer.from('<html>'))).status, 400)
  assert.equal((await post('/plans', { ...draft, endMs: 5000 })).status, 400)
  assert.equal((await post('/plans', { ...draft, mediaId: '../nodeloom.sqlite' })).status, 400)
  assert.equal((await post('/plans', { ...draft, faceId: 'absent' })).status, 404)
  assert.equal((await approve((await review()).id)).status, 409)
  const clip = { mediaId: media.id, startMs: 0, endMs: 1000 }
  const caption = { text: '안녕', position: 'center', startMs: 0, endMs: 600 }
  const edit = { shots: [clip], captions: [caption], fit: 'contain', keepAudio: true, musicVolume: 0.3 }
  for (const bad of [
    { musicId: media.id },
    { musicVolume: 1.1 },
    { captions: [caption, caption] },
    { shots: Array(9).fill(clip) },
    { captions: [{ ...caption, endMs: 1200 }] },
  ])
    assert.equal((await post('/export', { ...edit, ...bad })).status, 400)
  const response = await post('/export', edit)
  assert.equal(response.status, 200, response.ok ? '' : await response.text())
  const result: ReelMedia = await response.json()
  assert.equal(result.kind, 'export')
  assert.deepEqual([result.width, result.height], [1080, 1920])
  assert.equal((await (await get()).json()).runs.length, 0)
})

test('a preparation failure is final and does not imply that a generation request may be in flight', async (t) => {
  const { approve, review, restart } = await setup(t, {
    available: () => ({ local: [], fal: ['motion'] }),
    async submit() {
      throw new PreparationFailed()
    },
    async poll() {
      throw new Error()
    },
  })
  const { id } = await review()
  const run = await (await approve(id)).json()
  assert.equal(run.state, 'failed')
  assert.match(run.error, /준비/)
  await restart()
  assert.deepEqual(await (await approve(id)).json(), run)
})

test('result processing is exclusive across runs and an expired result leaves the queue', async (t) => {
  let enter!: () => void, release!: () => void
  const started = new Promise<void>((resolve) => {
    enter = resolve
  })
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let checks = 0
  const { approve, review, refresh } = await setup(t, {
    available: () => ({ local: [], fal: ['motion'] }),
    async submit(plan) {
      return plan.id
    },
    async poll() {
      if (++checks > 1) return 'pending'
      enter()
      await wait
      return 'expired'
    },
  })
  const one = await review()
  const two = await review()
  await approve(one.id)
  await approve(two.id)
  const first = refresh(one.id)
  await started
  try {
    assert.equal((await refresh(two.id)).status, 409)
  } finally {
    release()
  }
  const run = await (await first).json()
  assert.equal(run.state, 'failed')
  assert.match(run.error, /만료/)
  assert.deepEqual(await (await refresh(one.id)).json(), run)
  assert.equal(checks, 1)
  assert.equal((await (await refresh(two.id)).json()).state, 'pending')
})
