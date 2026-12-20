import assert from 'node:assert/strict'
import test from 'node:test'
import { pageForShot, sheetCell, sheetLayout } from '../../src/character/sheetLayout.ts'
import { guideCatalog } from '../../src/character/catalog.ts'

test('every shot in a nonempty guide has one visible cell on its own page', () => {
  const max = guideCatalog().length
  for (let count = 1; count <= max; count++) {
    const seen = new Set<string>()
    for (let i = 0; i < count; i++) {
      const { page, start, end, columns, rows } = sheetLayout(count, pageForShot(i))
      assert.ok(start <= i && i < end && end <= count)
      const { column, row } = sheetCell(i - start, columns)
      assert.ok(column < columns && columns <= 4 && row < rows && rows <= 2)
      seen.add([page, column, row].join('/'))
    }
    assert.equal(seen.size, count)
    assert.deepEqual(sheetLayout(count, max), sheetLayout(count, pageForShot(count - 1)))
  }
})
