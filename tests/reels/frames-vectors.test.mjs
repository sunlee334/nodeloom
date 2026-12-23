import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { frameAt, framesForClip } from '../../server/reels/frames.ts'
const lines = readFileSync(process.argv[2] ?? 0, 'utf8')
  .trim()
  .split('\n')
test('ReelFrames와 실제 누적 프레임 계산이 일치한다', () => {
  assert.equal(lines.length, 1016)
  for (const line of lines) {
    assert.match(line, /^VECTOR( [0-9]+){5}$/)
    const [start, duration, ...expected] = line.split(' ').slice(1).map(Number)
    const actual = [frameAt(start), frameAt(start + duration), framesForClip(start, duration)]
    assert.deepEqual(actual, expected, line)
  }
})
