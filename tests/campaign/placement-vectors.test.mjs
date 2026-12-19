import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { placeAxis } from '../../src/campaign/placement.ts'

const cases = readFileSync(process.argv[2] ?? 0, 'utf8')
  .trimEnd()
  .split('\n')
assert.equal(cases.length, 16 + 256)

function compare(line) {
  assert.match(line, /^VECTOR \d+ \d+ \d+ \d+$/)
  const [frame, span, percent, expected] = line.split(' ').slice(1).map(Number)
  assert.equal(placeAxis(frame, span, percent), expected, line)
}

test('16 product position boundaries match Lean', () => cases.slice(0, 16).forEach(compare))
test('256 fixed-seed product positions match Lean', () => cases.slice(16).forEach(compare))
