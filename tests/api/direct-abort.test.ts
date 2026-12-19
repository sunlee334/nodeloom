import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import test from 'node:test'
import { execute, parseJob } from '../../server/jobs.ts'

const path = 'public/examples/model.webp'
const asset = {
  id: 'photo',
  name: 'model',
  width: 1,
  height: 1,
  created: 0,
  tags: [],
  folder: '',
  url: '',
  thumb: '',
  favorite: false,
}
const photo = { path, asset, bytes: statSync(path).size, format: 'webp' }
const input = { id: 'job', canvas: 'canvas', node: 'node', prompt: 'Sea' }

for (const [kind, sources] of [
  ['generate', [photo]],
  ['analyze', [photo]],
  ['generate', []],
  ['assistant', []],
] as const) {
  test(`direct ${kind} ${sources.length ? 'with' : 'without'} input image honors cancellation before and during dispatch`, async (t) => {
    const key = process.env.OPENAI_API_KEY
    process.env.OPENAI_API_KEY = 'test-only'
    t.after(() => {
      if (key === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = key
    })
    const job = parseJob({ ...input, kind, images: sources.map((s) => s.asset.id) }, false)
    const early = new AbortController()
    const late = new AbortController()
    const aborted: boolean[] = []
    t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
      if (url.startsWith('data:')) return new Response()
      late.abort()
      aborted.push(!!options.signal?.aborted)
      throw new Error('mock transfer ended')
    })
    const pending = execute(job, [...sources], undefined, early.signal)
    early.abort()
    await assert.rejects(pending)
    assert.deepEqual(aborted, [])
    await assert.rejects(execute(job, [...sources], undefined, late.signal))
    assert.deepEqual(aborted, [true])
  })
}
