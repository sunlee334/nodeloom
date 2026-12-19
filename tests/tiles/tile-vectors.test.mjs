import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'

const source = readFileSync('server/upscale.ts', 'utf8')
const definition = source.match(/^function\* tiles\([\s\S]+?^\}/m)?.[0]
assert.ok(definition)
const {tiles} = await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes('export ' + definition)))
const cases = readFileSync(process.argv[2] ?? 0, 'utf8').trimEnd().split('\n')
assert.equal(cases.length, 274)

function compare(line) {
  const [kind, length, ...expected] = line.split(' ')
  assert.equal(kind, 'VECTOR')
  let index = 0
  for (const {start, size, crop, output} of tiles(Number(length))) {
    assert.equal([start, size, crop, output].join(','), expected[index], 'Length ' + length + ' tile ' + index)
    index++
  }
  assert.equal(index, expected.length)
}

test('detect bad start, size, crop, output or missing tile', () => {
  for (const wrong of ['1,1,0,2', '0,2,0,2', '0,1,1,2', '0,1,0,1', '']) {
    assert.throws(() => compare('VECTOR 1 ' + wrong), assert.AssertionError)
  }
})
test('16 boundary lengths', () => cases.slice(0, 16).forEach(compare))
test('256 fixed-seed lengths', () => cases.slice(16, 272).forEach(compare))
test('pixel limit and one below', () => cases.slice(272).forEach(compare))
