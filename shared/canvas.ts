import type { Canvas, Graph } from './model.ts'

export function canvasFilename(name: string) {
  const stem = name
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f\p{Cs}]/gu, '_')
    .trim()
    .replace(/\.nodeloom$/i, '')
    .replace(/^\.+/, '')
  return (Array.from(stem).slice(0, 60).join('') || 'canvas') + '.nodeloom'
}

export function referencedAssets(graphs: Graph[]) {
  const ids = new Set<string>()
  for (const graph of graphs) {
    for (const { data } of graph.nodes) {
      for (const id of [
        data.assetId,
        data.selected,
        data.pinnedInput,
        data.product?.assetId,
        data.shotProductId,
        ...(data.batch ?? []),
        ...(data.history ?? []),
      ]) {
        if (id) ids.add(id)
      }
      if (data.kind === 'generate' || data.kind === 'upscale') {
        for (const outputs of data.partial?.outputs ?? []) {
          for (const id of outputs) ids.add(id)
        }
      }
    }
  }
  return [...ids]
}

export function availableCanvasName(canvases: Canvas[], base: string) {
  const names = new Set(canvases.map((c) => c.name))
  let name = base
  for (let i = 2; names.has(name); i++) name = base + ' ' + i
  return name
}
