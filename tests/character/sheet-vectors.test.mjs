import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { pageForShot, sheetCell, sheetLayout } from '../../src/character/sheetLayout.ts'

const vectors = readFileSync(process.argv[2] ?? 0, 'utf8')
  .trimEnd()
  .split('\n')
assert.equal(vectors.length, 1016)

function compare(line) {
  const [count, requested, index, ...expected] = line.split(',').map(Number)
  const { pages, page, start, end, columns, rows } = sheetLayout(count, requested)
  const { column, row } = sheetCell(index % (end - start), columns)
  assert.deepEqual([pages, page, start, end, columns, rows, pageForShot(index), column, row], expected, line)
}

test('16 reference sheet boundaries', () => vectors.slice(0, 16).forEach(compare))
test('1,000 fixed-seed reference sheet layouts', () => vectors.slice(16).forEach(compare))
