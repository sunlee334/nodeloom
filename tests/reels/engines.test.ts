import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { falModels, reelEngines } from '../../server/reels/engines.ts'
import { maxReelBytes, reelModes, type ReelMode, type ReelPlan } from '../../shared/reels.ts'

const key = 'test-secret-never-send'
test('production Node loads the server with its native TypeScript support', () => {
  execFileSync(process.execPath, ['--input-type=module', '-e', "import './server/app.ts'"])
})

function plan(mode: ReelMode, engine: 'fal' | 'local' = 'fal'): ReelPlan {
  return {
    id: 'approval',
    model: engine === 'fal' ? falModels[mode] : 'comfyui/' + mode,
    instruction: '참고 동작을 @Element1에 적용 "따옴표" {{video}}',
    costMillis: engine === 'fal' ? 630 : 0,
    draft: {
      mode,
      engine,
      mediaId: 'source',
      faceId: 'portrait',
      bodyId: 'body',
      startMs: 100,
      endMs: 5100,
      prompt: '',
      appearance: '',
      preserve: ['face'],
    },
  }
}

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'reel-engine-'))
  const old = process.env
  process.env = {
    ...old,
    FAL_KEY: key,
    NODELOOM_COMFY_URL: 'http://127.0.0.1:8188',
    NODELOOM_COMFY_WORKFLOWS: dir,
  }
  t.after(async () => {
    process.env = old
    await rm(dir, { force: true, recursive: true })
  })
  const files = { video: join(dir, 'input.mp4'), face: join(dir, 'face.png'), body: join(dir, 'body.webp') }
  await writeFile(files.video, 'silent trimmed clip')
  await sharp({ create: { width: 8, height: 16, channels: 3, background: 'green' } })
    .png()
    .toFile(files.face)
  await sharp({ create: { width: 300, height: 900, channels: 3, background: 'blue' } })
    .webp()
    .toFile(files.body)
  return { dir, files, output: join(dir, 'output.mp4') }
}

function fakeNetwork(t: TestContext, handle: (request: Request) => Response | Promise<Response>) {
  const sent: Request[] = []
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    assert.equal(request.redirect, 'error')
    assert.ok(init?.signal)
    sent.push(request)
    return handle(request)
  })
  return sent
}

const root = 'https://queue.fal.run/fal-ai/kling-video/requests/request1'
const cdn = 'https://v3b.fal.media'
function storage(url: URL) {
  if (url.origin === 'https://rest.fal.ai')
    return Response.json({ upload_url: cdn + '/upload', file_url: cdn + '/file' })
  if (url.origin === cdn && url.pathname === '/upload') return new Response('ok')
}

test('all three fal modes transfer approved files and submit once to the matching endpoint', async (t) => {
  const { files } = await fixture(t)
  const sent = fakeNetwork(t, async (request) => {
    if (request.url.startsWith('https://rest.fal.ai/')) {
      const { file_name } = await request.json()
      return Response.json({ upload_url: cdn + '/upload/' + file_name, file_url: cdn + '/file/' + file_name })
    }
    if (request.method === 'PUT') return new Response('ok')
    return Response.json({ request_id: 'request1' })
  })
  const e = reelEngines()
  assert.deepEqual(e.available(), { fal: [...reelModes], local: [] })
  for (const mode of reelModes) {
    sent.length = 0
    const approved = plan(mode)
    assert.equal(await e.submit(approved, files), 'request1')
    const posts = sent.filter((r) => r.url.startsWith('https://queue.fal.run/'))
    assert.equal(posts.length, 1)
    assert.equal(posts[0].url, 'https://queue.fal.run/' + falModels[mode])
    assert.equal(posts[0].method, 'POST')
    assert.equal(posts[0].headers.get('X-Fal-No-Retry'), '1')
    assert.equal(posts[0].headers.get('X-Fal-Store-IO'), '0')
    const data = await posts[0].json()
    assert.equal(data.prompt, approved.instruction)
    const roles: Record<string, string> = {}
    for (const r of sent) {
      assert.equal(r.headers.get('authorization'), r.url.startsWith(cdn) ? null : 'Key ' + key)
      if (r.method !== 'PUT') continue
      const file = r.url.replace('/upload/', '/file/')
      if (r.headers.get('content-type') === 'video/mp4') {
        assert.equal(await r.text(), 'silent trimmed clip')
        roles.clip = file
      } else {
        const image = sharp(Buffer.from(await r.arrayBuffer()))
        const { width, height, exif } = await image.metadata()
        assert.ok(width >= 340 && height >= 340 && width / height >= 0.4 && width / height <= 2.5)
        assert.equal(exif, undefined)
        roles[width / height === 0.5 ? 'face' : 'body'] = file
      }
    }
    assert.equal(new Set(Object.values(roles)).size, 3)
    assert.equal(data.video_url, roles.clip)
    assert.deepEqual(data.elements, [{ frontal_image_url: roles.face, reference_image_urls: [roles.body] }])
    if (mode === 'motion') {
      assert.equal(data.image_url, roles.body)
      assert.equal(data.character_orientation, 'video')
      assert.equal(data.keep_original_sound, false)
    } else {
      assert.equal(data.keep_audio, false)
      assert.equal(data.duration, mode === 'style' ? '5' : undefined)
      assert.equal(data.aspect_ratio, mode === 'style' ? '9:16' : undefined)
    }
  }
})

test('fal 503, missing config and mismatched model never trigger a retry or fallback', async (t) => {
  const { files } = await fixture(t)
  const sent = fakeNetwork(
    t,
    (request) => storage(new URL(request.url)) ?? new Response(key, { status: 503 }),
  )
  const e = reelEngines()
  delete process.env.FAL_KEY
  const missing = reelEngines()
  assert.deepEqual(missing.available().fal, [])
  await assert.rejects(missing.submit(plan('motion'), files))
  await assert.rejects(e.submit({ ...plan('motion'), model: falModels.style }, files))
  assert.equal(sent.length, 0)
  await assert.rejects(e.submit(plan('motion'), files), (error) => !String(error).includes(key))
  assert.equal(sent.filter((r) => r.url.startsWith('https://queue.fal.run/')).length, 1)
})

test('a substituted upload host or malformed queue id cannot redirect approved files or credentials', async (t) => {
  const { files, output } = await fixture(t)
  const sent = fakeNetwork(t, () =>
    Response.json({ upload_url: 'http://localhost/secret', file_url: cdn + '/file' }),
  )
  const e = reelEngines()
  await assert.rejects(e.poll(plan('motion'), '../another', output))
  await assert.rejects(e.submit(plan('motion'), files))
  assert.equal(sent.length, 1)
  assert.equal(new URL(sent[0].url).origin, 'https://rest.fal.ai')
})

test('fal poll reads status and capped result without sending credentials to a CDN or following links', async (t) => {
  const { output } = await fixture(t)
  let state: object = { status: 'IN_QUEUE' }
  let result = 'http://127.0.0.1:443/internal.mp4'
  let size = String(maxReelBytes + 1)
  const sent = fakeNetwork(t, (request) => {
    if (request.url === root + '/status') return Response.json(state)
    if (request.url === root) return Response.json({ video: { url: result } })
    return new Response('video', { headers: { 'Content-Length': size } })
  })
  const e = reelEngines()
  const poll = () => e.poll(plan('replace'), 'request1', output)
  assert.equal(await poll(), 'pending')
  state = { status: 'COMPLETED', error: 'rejected' }
  assert.equal(await poll(), 'failed')
  state = { status: 'COMPLETED' }
  await assert.rejects(poll())
  result = 'https://fal.media.evil.invalid/test.mp4'
  await assert.rejects(poll())
  assert.ok(sent.every((r) => r.url.startsWith(root)))
  result = cdn + '/clip.mp4'
  await assert.rejects(poll())
  size = '5'
  assert.equal(await poll(), 'done')
  assert.equal(await readFile(output, 'utf8'), 'video')
  assert.ok(sent.every((r) => r.method === 'GET'))
  assert.ok(sent.filter((r) => r.url === result).every((r) => !r.headers.has('authorization')))
})

const template = {
  '1': { class_type: 'LoadVideo', inputs: { file: '{{video}}' } },
  '2': { class_type: 'LoadImage', inputs: { image: '{{face}}' } },
  '3': { class_type: 'LoadImage', inputs: { image: '{{body}}' } },
  '4': { class_type: 'Example', inputs: { text: '{{prompt}}', seconds: '{{duration}}', clip: ['1', 0] } },
}
test('local workflows are read at startup and placeholders change only literal input values', async (t) => {
  const { dir, files, output } = await fixture(t)
  const workflow = join(dir, 'motion.json')
  await writeFile(workflow, JSON.stringify(template))
  await writeFile(join(dir, 'replace.json'), JSON.stringify({ '1': template['1'] }))
  await writeFile(join(dir, 'style.json'), '{')
  const e = reelEngines()
  assert.deepEqual(e.available().local, ['motion'])
  process.env.NODELOOM_COMFY_URL = 'https://example.invalid/'
  assert.deepEqual(reelEngines().available().local, [])
  await writeFile(workflow, '{}')
  let history: object = {}
  const inputNames: string[] = []
  const sent = fakeNetwork(t, async (request) => {
    const url = new URL(request.url)
    if (url.pathname === '/upload/image') {
      const image = (await request.formData()).get('image') as File
      inputNames.push(image.name)
      return Response.json({ name: image.name, type: 'input', subfolder: '' })
    }
    if (url.pathname === '/prompt') return Response.json({ prompt_id: 'request1' })
    if (url.pathname === '/history/request1') return Response.json(history)
    if (url.pathname === '/view') return new Response('MP4')
    return new Response(null, { status: 404 })
  })
  await assert.rejects(e.submit(plan('style', 'local'), files))
  assert.equal(sent.length, 0)
  const approved = plan('motion', 'local')
  assert.equal(await e.submit(approved, files), 'request1')
  const { prompt } = await sent.find((r) => r.url.endsWith('/prompt'))!.json()
  assert.equal(inputNames.length, 3)
  assert.deepEqual([prompt['1'].inputs.file, prompt['2'].inputs.image, prompt['3'].inputs.image], inputNames)
  assert.deepEqual(prompt['4'].inputs, { text: approved.instruction, seconds: 5, clip: ['1', 0] })
  const poll = () => e.poll(approved, 'request1', output)
  assert.equal(await poll(), 'pending')
  history = { request1: { status: { status_str: 'error', completed: false } } }
  assert.equal(await poll(), 'failed')
  const item = { filename: 'clip.mp4', type: 'output', subfolder: 'reels' }
  history = {
    request1: {
      status: { status_str: 'success', completed: true },
      outputs: { '2': { gifs: [{ ...item, subfolder: '../../private' }] } },
    },
  }
  assert.equal(await poll(), 'failed')
  assert.ok(sent.every((r) => !r.url.includes('/view?')))
  history = {
    request1: {
      status: { status_str: 'success', completed: true },
      outputs: { '2': { images: [{ ...item, filename: 'unrelated.png' }, item] } },
    },
  }
  assert.equal(await poll(), 'done')
  assert.equal(await readFile(output, 'utf8'), 'MP4')
  const view = new URL(sent.at(-1)!.url)
  assert.equal(view.searchParams.get('subfolder'), 'reels')
  assert.equal(view.searchParams.get('filename'), 'clip.mp4')
  assert.ok(sent.every((r) => r.url.startsWith('http://127.0.0.1:8188/') && !r.headers.has('authorization')))
})

test('fal upload failure is reported before generation and never sends a queue request', async (t) => {
  const { files } = await fixture(t)
  const calls = fakeNetwork(t, () => new Response(key, { status: 403 }))
  await assert.rejects(reelEngines().submit(plan('motion'), files), /준비/)
  assert.ok(calls.every((r) => new URL(r.url).origin === 'https://rest.fal.ai'))
})

test('fal HTTP 410 marks a confirmed expiry and does not import the response as a clip', async (t) => {
  const { output } = await fixture(t)
  fakeNetwork(t, (r) =>
    r.url === root + '/status'
      ? Response.json({ status: 'COMPLETED' })
      : r.url === root
        ? Response.json({ video: { url: cdn + '/gone.mp4' } })
        : new Response('gone', { status: 410 }),
  )
  assert.equal(await reelEngines().poll(plan('motion'), 'request1', output), 'expired')
  await assert.rejects(readFile(output), { code: 'ENOENT' })
})
