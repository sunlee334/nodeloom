import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteMillis, validRange } from '../../shared/reels.ts'

test('generation stays inside the source, supports whole seconds, and rounds no prices', () => {
  for (const [startMs, endMs, expected] of [
    [-1, 4999, false],
    [0, 0, false],
    [1000, 0, false],
    [0, 2999, false],
    [0, 3000, true],
    [0, 3001, false],
    [10, 15010, true],
    [11, 15011, false],
    [0, 16000, false],
  ] as const)
    assert.equal(validRange({ startMs, endMs }, 15010, 'style'), expected)
  assert.equal(validRange({ startMs: 1, endMs: 30001 }, 30001, 'motion'), true)
  assert.equal(validRange({ startMs: 0, endMs: 16000 }, 50000, 'replace'), false)
  assert.equal(validRange({ startMs: 100, endMs: 601 }, 601), true)
  assert.equal(validRange({ startMs: 0, endMs: 1.2 }, 5), false)
  assert.equal(validRange({ startMs: 0, endMs: 1 }, 500), false)
  assert.equal(quoteMillis('fal', { startMs: 1, endMs: 5001 }), 630)
  assert.equal(quoteMillis('local', { startMs: 0, endMs: 15000 }), 0)
})
