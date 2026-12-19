import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { canAdmitLocal } from '../../server/runtime/resources.ts'
import { execute, parseJob } from '../../server/jobs.ts'
import type { Asset } from '../../shared/model.ts'

test('new local work yields to edits, the two-worker cap and memory reservations', () => {
  const giB = 1024 ** 3
  assert(canAdmitLocal(0, 0, giB, true, 4 * giB))
  assert(canAdmitLocal(1, giB, giB, false, 4 * giB))
  assert(!canAdmitLocal(1, giB, giB, false, 3 * giB))
  assert(!canAdmitLocal(1, 0, 0, true, 4 * giB))
  assert(!canAdmitLocal(2, 0, 0, false, 4 * giB))
})

test('the original portrait and landscape stay unchanged and optimization is opt-in', async () => {
  const sources = await Promise.all(
    ['model', 'alps'].map(async (name) => {
      const path = 'public/examples/' + name + '.webp'
      const bytes = await readFile(path)
      const image = await sharp(bytes).metadata()
      const asset: Asset = {
        id: name,
        name,
        width: image.width,
        height: image.height,
        created: 0,
        tags: [],
        folder: '',
        url: '',
        thumb: '',
        favorite: false,
      }
      return { path, asset, bytes: bytes.length, format: 'webp', original: bytes }
    }),
  )
  const input = {
    kind: 'analyze',
    model: 'offline',
    effort: 'low',
    id: 'check',
    node: 'n',
    canvas: 'c',
    images: ['model', 'alps'],
    prompt: 'Test',
  }
  const sent: string[][] = []
  for (const optimizeReferences of [undefined, true]) {
    await execute(parseJob({ ...input, optimizeReferences }, true), sources, {
      catalog: async () => ({ models: [] }),
      generate: async (req) => {
        sent.push(req.images)
        return { text: 'ok', images: [] }
      },
    })
  }
  for (const [i, s] of sources.entries()) {
    assert.equal(sent[0][i], 'data:image/webp;base64,' + s.original.toString('base64'))
    const copy = Buffer.from(sent[1][i].split(',')[1], 'base64')
    const { format, width, height } = await sharp(copy).metadata()
    assert.equal(format, 'webp')
    assert.equal(Math.max(width, height), Math.min(1536, Math.max(s.asset.width, s.asset.height)))
    const expected = await sharp(s.original).resize(width, height).removeAlpha().raw().toBuffer()
    const actual = await sharp(copy).removeAlpha().raw().toBuffer()
    assert.equal(actual.length, expected.length)
    const mse = actual.reduce((sum, p, k) => sum + (p - expected[k]) ** 2, 0) / actual.length
    assert(10 * Math.log10((255 * 255) / mse) > 30)
    assert.deepEqual(await readFile(s.path), s.original)
  }
})
