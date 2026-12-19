import { copyGraph, empty } from '../canvas/graph'
import type { Canvas, Graph } from '../../shared/model'

export function forkVersion(source: Canvas, versionId: string, name: string): Canvas {
  const copy = copyGraph(source)
  copy.nodes.forEach((node, i) => (node.selected = source.nodes[i].selected))
  copy.edges.forEach((edge, i) => (edge.selected = source.edges[i].selected))
  return {
    ...empty(source.project, name),
    ...copy,
    versionId,
    viewport: source.viewport && { ...source.viewport },
  }
}

function bounds({ nodes }: Graph) {
  const positions = new Map(nodes.map((node) => [node.id, node.position]))
  let left = Infinity,
    right = -Infinity,
    top = Infinity
  for (const node of nodes) {
    const parent = node.parentId ? positions.get(node.parentId) : undefined
    const x = node.position.x + (parent?.x ?? 0)
    const width = node.measured?.width ?? node.width ?? (Number(node.style?.width) || 420)
    left = Math.min(left, x)
    right = Math.max(right, x + width)
    top = Math.min(top, node.position.y + (parent?.y ?? 0))
  }
  return { left, right, top }
}

export function freeSpace(current: Graph, path: Graph) {
  if (!current.nodes.length || !path.nodes.length) return { x: 0, y: 0 }
  const before = bounds(current)
  const added = bounds(path)
  return { x: before.right + 120 - added.left, y: before.top - added.top }
}

export function branchName(canvases: Canvas[], project: string, base: string) {
  const names = new Set(canvases.filter((c) => c.project === project).map((c) => c.name))
  let name = base
  for (let i = 2; names.has(name); i++) name = base + ' ' + i
  return name
}
