// Optional isolated Docker probe. tools/perf/http.sh supplies test-only node_modules.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'

const [framework, store] = process.argv.slice(2)
assert(['express', 'fastify'].includes(framework))
assert(['sqlite', 'postgres'].includes(store))
const table = 'perf_' + randomUUID().replaceAll('-', '')

async function open() {
  if (store === 'sqlite') {
    const db = new DatabaseSync('/tmp/' + table)
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL')
    const cache = new Map()
    return {
      query(sql, ...args) {
        if (!cache.has(sql)) cache.set(sql, db.prepare(sql.replace(/\$\d/g, '?')))
        return cache.get(sql).all(...args)
      },
      close: () => db.close(),
    }
  }
  const { Pool } = await import('pg')
  const pool = new Pool({
    user: 'postgres',
    database: 'postgres',
    host: '127.0.0.1',
    password: process.env.PERF_DB_PASSWORD,
    max: 4,
  })
  return {
    async query(text, ...values) {
      return (await pool.query({ text, values, name: text.slice(0, 16) })).rows
    },
    close: () => pool.end(),
  }
}
const db = await open()
await db.query('CREATE TABLE ' + table + ' (id INT PRIMARY KEY, plan TEXT NOT NULL, state INT NOT NULL)')

const app = (await import(framework)).default()
if (framework === 'express') app.use((await import('express')).default.json())
app.post('/run', async ({ body: { id, plan } }, res) => {
  const created = await db.query(
    'INSERT INTO ' + table + ' VALUES ($1,$2,1) ON CONFLICT DO NOTHING RETURNING id',
    id,
    plan,
  )
  const current = !created.length && (await db.query('SELECT plan FROM ' + table + ' WHERE id=$1', id))[0]
  res.status(current && current.plan !== plan ? 409 : 202).send({ id })
})
app.post('/cancel', async ({ body: { id } }, res) => {
  const rows = await db.query('UPDATE ' + table + ' SET state=2 WHERE id=$1 AND state=1 RETURNING id', id)
  res.status(rows.length ? 200 : 404).send({ id })
})
const options = { host: '127.0.0.1', port: 0 }
const server = framework === 'express' ? app.listen(options) : app.server
if (framework === 'express') await once(server, 'listening')
else await app.listen(options)
const url = 'http://127.0.0.1:' + server.address().port
const idleMiB = process.memoryUsage.rss() / 1024 ** 2
let next = 0
const plan = 'p'.repeat(2048)
async function load(concurrency, n) {
  const receipt = [],
    cancel = []
  async function post(action, id, plan, status, timings) {
    const started = performance.now()
    const response = await fetch(url + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, plan }),
    })
    assert.equal(response.status, status)
    assert.equal((await response.json()).id, id)
    timings?.push(performance.now() - started)
  }
  const start = performance.now()
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let i = 0; i < n / concurrency; i++) {
        const id = next++
        await post('/run', id, plan, 202, receipt)
        await post('/run', id, plan, 202)
        await post('/run', id, plan + 'x', 409)
        if (id % 2) await post('/cancel', id, undefined, 200, cancel)
      }
    }),
  )
  const p95 = (values) => values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
  return {
    concurrency,
    n,
    total: performance.now() - start,
    receiptP95: p95(receipt),
    cancelP95: p95(cancel),
  }
}

await load(4, 96)
const samples = []
for (const concurrency of [1, 4, 4, 1, 1, 4]) samples.push(await load(concurrency, 256))
await new Promise((resolve) => server.close(resolve))
const restart = performance.now()
await db.close()
const reopened = await open()
const rows = await reopened.query('SELECT * FROM ' + table + ' ORDER BY id')
const recovery = performance.now() - restart
assert.equal(rows.length, next)
rows.forEach((row, i) => {
  assert.equal(row.id, i)
  assert.equal(row.plan, plan)
  assert.equal(row.state, 1 + (i % 2))
})
await reopened.close()
const peakMiB = process.resourceUsage().maxRSS / 1024
console.log(JSON.stringify({ framework, store, samples, idleMiB, peakMiB, recovery, verified: rows.length }))
