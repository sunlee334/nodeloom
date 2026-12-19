import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const lang = fileURLToPath(new URL('./lang/', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'nodeloom-probes-'))
const count = 512
const recordSize = 2048
const input = join(dir, 'requests')
const go = join(dir, 'probe-go')
const rust = join(dir, 'probe-rust')

const commands = []
const journal = []
// 1 accepted, 2 canceled, 3 sent without a response, 4 completed.
for (let id = 0; id < count; id++) {
  const request = Buffer.alloc(recordSize)
  request[0] = 1
  request[1] = 1
  request.writeUInt32LE(id, 2)
  const conflict = Buffer.from(request)
  conflict[1] = 2
  commands.push(request, request, conflict)
  journal.push(request)
  if (id % 4) {
    const state = Buffer.from(request)
    state[0] = (id % 4) + 1
    commands.push(state)
    journal.push(state)
  }
}
const expected = Buffer.concat(journal)

function readSqlite(path) {
  const db = new DatabaseSync(path, { readOnly: true })
  const entries = db.prepare('SELECT body FROM events ORDER BY rowid').all()
  db.close()
  return Buffer.concat(entries.map((row) => row.body))
}

function percentile(values, quantile) {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * quantile) - 1]
}
function probe(name, index) {
  const path = join(dir, name + '-' + index)
  const binary = name === 'go' ? [go] : name === 'rust' ? [rust] : [process.execPath, join(lang, 'probe.ts')]
  const command = [...binary, input, path, name]
  if (process.platform === 'darwin') command.unshift('/usr/bin/time', '-l')
  const p = spawnSync(command[0], command.slice(1), { encoding: 'utf8' })
  assert.equal(p.status, 0, p.stderr)
  const { ms, storage, recovery, states, duplicate, conflict, receipt, cancel } = JSON.parse(p.stdout)
  assert.equal(duplicate, count)
  assert.equal(conflict, count)
  assert.equal(states, '1234'.repeat(count / 4))
  assert.equal(receipt.length, count)
  assert.equal(cancel.length, count / 4)
  const log = name.startsWith('sqlite') ? readSqlite(path) : readFileSync(path)
  assert.ok(expected.equals(log), name + ' journal differs')
  const bytes = Number(p.stderr.match(/(\d+)\s+maximum resident set size/)?.[1])
  return {
    ms,
    storagePct: (100 * storage) / ms,
    recovery,
    receiptP95: percentile(receipt, 0.95),
    cancelP95: percentile(cancel, 0.95),
    ...(bytes && { peakMiB: bytes / 1024 ** 2 }),
  }
}
try {
  writeFileSync(input, Buffer.concat(commands))
  execFileSync('go', ['build', '-trimpath', '-o', go, join(lang, 'probe.go')])
  execFileSync('rustc', ['--edition', '2021', '-O', '-o', rust, join(lang, 'probe.rs')])
  const names = ['typescript', 'go', 'rust', 'sqlite', 'sqlite-fullfsync']
  const samples = Object.fromEntries(names.map((name) => [name, []]))
  for (let round = 0; round <= names.length * 2; round++) {
    for (let i = 0; i < names.length; i++) {
      const name = names[(round + i) % names.length]
      const measurements = probe(name, round)
      if (round) samples[name].push(measurements)
    }
  }
  for (const [name, rows] of Object.entries(samples)) {
    const stats = {}
    for (const key of Object.keys(rows[0])) {
      const values = rows.map((row) => row[key]).sort((a, b) => a - b)
      stats[key] = [
        Math.min(...values),
        (values[names.length - 1] + values[names.length]) / 2,
        Math.max(...values),
      ].map((value) => Number(value.toFixed(4)))
    }
    console.log(JSON.stringify({ name, runs: rows.length, errors: 0, rangeMedian: stats }))
  }
} finally {
  rmSync(dir, { recursive: true })
}
