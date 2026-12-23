import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { validRange, quoteMillis } from '../../shared/reels.ts'

test('ReelLimits hand-picked and seeded vectors agree with the shared TypeScript code', () => {
  const lines = readFileSync(process.argv[2] ?? 0, 'utf8')
    .trim()
    .split('\n')
  assert.equal(lines.length, 1021)
  const hits = [0, 0]
  for (const [i, line] of lines.entries()) {
    const [marker, mode, s, e, d, ok, paid, local] = line.split(' ')
    assert.equal(marker, 'VECTOR', line)
    const range = { startMs: Number(s), endMs: Number(e) }
    const name = mode.split('.').at(-1)
    const accepted = validRange(range, Number(d), name === 'edit' ? undefined : name)
    assert.equal(accepted, ok === 'true', line)
    if (accepted && name !== 'edit') {
      assert.equal(quoteMillis('fal', range), Number(paid), line)
      assert.equal(quoteMillis('local', range), Number(local), line)
      hits[Number(i >= 21)]++
    } else assert.equal(paid, '-', line)
  }
  assert.ok(hits.every((n) => n > 0))
  console.log('Agreed on 21 hand-picked and 1000 generated. Accepted and quoted fal/local', hits)
})
