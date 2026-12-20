import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inArchiveBudget } from '../../server/storage/portableCanvas.ts'

const cases = readFileSync(process.argv[2] ?? 0, 'utf8')
  .trimEnd()
  .split('\n')
assert.equal(cases.length, 24 + 1000)

function compare(line) {
  const [marker, entries, total, bytes, manifest, accepted] = line.split(' ')
  assert.equal(marker, 'VECTOR')
  assert.match(manifest, /^(true|false)$/)
  assert.match(accepted, /^(true|false)$/)
  assert.equal(
    inArchiveBudget(Number(entries), Number(total), Number(bytes), manifest === 'true'),
    accepted === 'true',
    line,
  )
}

test('24 archive boundaries match Lean', () => cases.slice(0, 24).forEach(compare))
test('1000 fixed-seed archive sizes match Lean', () => cases.slice(24).forEach(compare))
test('archive entries and byte counts must be safe integers', () => {
  for (const bad of [0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(inArchiveBudget(bad, 0, 1, false), false)
    assert.equal(inArchiveBudget(0, bad, 1, false), false)
    assert.equal(inArchiveBudget(0, 0, bad, true), false)
  }
})
