import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import express from 'express'
import sharp from 'sharp'
import { createApp } from '../../server/app.ts'

// This helper only runs in a disposable container with a copy of seed.mjs output.
const db = new DatabaseSync('/data/nodeloom.sqlite', { readOnly: true })
assert.equal(
  db.prepare("SELECT count(*) AS n FROM assets WHERE json_extract(metadata,'$.name') LIKE 'Study %'").get().n,
  10000,
)
const sources = db.prepare("SELECT hash FROM assets WHERE format = 'png' ORDER BY rowid LIMIT 16").all()
assert.equal(sources.length, 16)
db.close()
const model = {
  id: 'gpt-perf',
  label: 'GPT fixture',
  efforts: ['medium'],
  defaultEffort: 'medium',
  isDefault: true,
  vision: true,
}
// Each browser trial submits just one job and waits for completion.
let accepted = 0,
  started = 0,
  finished = 0,
  generated = 0
const app = express()
app.use((request, response, next) => {
  if (request.method === 'POST' && request.path === '/api/runs')
    response.once('finish', () => {
      accepted = performance.now()
    })
  next()
})
app.use(
  createApp('/data', {
    async catalog() {
      await delay(1100)
      return { models: [model] }
    },
    async generate(request, signal) {
      started = performance.now()
      assert.equal(request.kind, 'generate')
      assert.equal(request.model, model.id)
      assert.equal(request.effort, 'medium')
      await delay(200, undefined, { signal })
      assert.equal(request.images.length, 1)
      const input = Buffer.from(request.images[0].split(',')[1], 'base64')
      // Study 0 is black. Produce a fresh file on every successful trial.
      generated++
      const bytes = await sharp(input)
        .resize(1024, 1024)
        .linear([1, 1, 1], [generated % 256, (generated >> 8) % 256, 0])
        .webp({ lossless: true })
        .toBuffer()
      finished = performance.now()
      return { images: [bytes.toString('base64')] }
    },
  }),
)
let completed = 0
const workers = Number(process.env.PERF_WORKERS ?? 0)
assert([0, 1, 2, 4].includes(workers))
async function transform(index) {
  for (let i = index; ; i++) {
    const input = sources[i % sources.length]
    const bytes = await sharp('/data/originals/' + input.hash + '.png')
      .resize(640, 320)
      .webp()
      .toBuffer()
    assert(bytes.length > 0)
    completed++
    await delay(30)
  }
}
for (let i = 0; i < workers; i++) void transform(i)
app.get('/perf', (_request, response) =>
  response.json({
    fixture: 'perf-100',
    workers,
    completed,
    generated,
    timestamp: performance.now(),
    cpuMs: (process.cpuUsage().user + process.cpuUsage().system) / 1000,
    dispatch: started - accepted,
    generation: finished - started,
    sinceGeneration: performance.now() - finished,
    peakMiB: process.resourceUsage().maxRSS / 1024,
  }),
)
app.use(express.static('dist')).listen(4173, '0.0.0.0')
