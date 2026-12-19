import type { Data } from '../../shared/model.ts'
import { outputOf } from '../../shared/runtime.ts'

export const workspaceLimit = 16 * 1024 ** 2

export function outputBytes(value: { canvases: { nodes: { data: Data }[] }[] }) {
  let bytes = 0
  for (const canvas of value.canvases) {
    for (const { data } of canvas.nodes) {
      if (data.kind === 'note' || data.kind === 'group') continue
      const output = data.kind === 'prompt' || data.kind === 'image' ? { stale: data.stale } : outputOf(data)
      if (typeof output.signature !== 'string') delete output.signature
      if (typeof output.stale !== 'boolean') delete output.stale
      if (typeof output.sample !== 'boolean') delete output.sample
      if (output.partial) {
        const { signature, outputs } = output.partial
        output.partial = { signature, outputs }
      }
      const json = JSON.stringify(output)
      // Every data object also has kind and title. Its result fields add one comma and no braces.
      if (json !== '{}') bytes += Buffer.byteLength(json) - 1
    }
  }
  return bytes
}

export function fitsWorkspace(bytes: number, outputs: number, limit: number) {
  return bytes - outputs <= workspaceLimit && outputs <= limit
}
