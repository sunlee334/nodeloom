import { inputs } from '../../shared/graph/engine.ts'
import type { Asset, Canvas } from '../../shared/model.ts'

const MiB = 1024 ** 2
const headroom = 1024 * MiB

export function memoryFor(canvas: Canvas, node: string, resolve: (ids: string[]) => Asset[]) {
  const ids = inputs(canvas, node).images
  let largest = 0
  for (const { width, height } of resolve(ids)) {
    largest = Math.max(largest, width * height)
  }
  // The worker assembles float tiles and an RGB 2× output before PNG compression.
  return 256 * MiB + largest * 320
}

export function canAdmitLocal(
  active: number,
  reserved: number,
  request: number,
  editing: boolean,
  available: number,
) {
  if (!active) return true
  if (editing || active >= 2) return false
  return available > headroom + reserved + request
}
