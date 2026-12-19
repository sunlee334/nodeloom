import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fitsWorkspace } from '../../server/storage/workspaceSize.ts'

const cases = readFileSync(process.argv[2] ?? 0, 'utf8')
  .trimEnd()
  .split('\n')
assert.equal(cases.length, 13 + 1000)

function compare(line) {
  const [marker, , body, metadata, outputs, , limit, , fits] = line.split(' ')
  assert.equal(marker, 'VECTOR')
  assert.equal(
    fitsWorkspace(Number(body) - Number(metadata), Number(outputs), Number(limit)),
    fits === 'true',
    line,
  )
}

test('13 version size boundaries match Lean', () => cases.slice(0, 13).forEach(compare))
test('1000 fixed-seed version sizes match Lean', () => cases.slice(13).forEach(compare))
