import type { Asset, Block, Canvas, Data, GPTDefaults, Phase, Workspace } from './model.ts'

export type StepState = Phase | 'uncertain'
export type RunView = {
  id: string
  canvas: string
  name: string
  created: number
  state: StepState
  detached: boolean
  steps: Array<{
    id: string
    title: string
    state: StepState
    candidates?: string[]
    error?: string
    retryToken?: string
    attempt?: Pick<Data, 'model' | 'effort' | 'optimizeReferences'> & { prompt: string; images: string[] }
    resultText?: string
  }>
}

export type Change = {
  canvas: string
  node: string
  expected: string
  output: Pick<
    Data,
    'batch' | 'selected' | 'signature' | 'partial' | 'history' | 'resultText' | 'sample' | 'stale'
  >
  invalidate: boolean
}

export type RunFeed = { cursor: number; runs: RunView[]; changes: Change[]; assets: Asset[]; paused?: string }

export function inputsKey(canvas: Canvas, id: string, defaults?: GPTDefaults) {
  const nodes = new Map(canvas.nodes.map((node) => [node.id, node]))
  const parents = new Map<string, string[]>()
  for (const edge of canvas.edges) {
    if (!parents.has(edge.target)) parents.set(edge.target, [])
    parents.get(edge.target)!.push(edge.source)
  }
  const path = new Set([id])
  const records = []
  for (const key of path) {
    const node = nodes.get(key)
    if (!node) return ''
    const { stale, collapsed, history, signature, partial, ...data } = node.data
    const incoming = parents.get(key) ?? []
    for (const parent of incoming) path.add(parent)
    const setting =
      data.kind === 'generate'
        ? defaults?.image
        : data.kind === 'assistant' || data.kind === 'analyze'
          ? defaults?.text
          : undefined
    records.push([key, node.parentId, data, setting, incoming])
  }
  return JSON.stringify(records, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        )
      : value,
  )
}

export function outputOf(data: Change['output']): Change['output'] {
  const { batch, selected, signature, partial, history, resultText, sample, stale } = data
  return { batch, selected, signature, partial, history, resultText, sample, stale }
}

export function patchBlock(node: Block, part: Partial<Data>): Block {
  const data = { ...node.data, ...part }
  const next = { ...node, data }
  if (
    node.previewAssetId &&
    (data.mode !== 'select' || data.selected || (part.batch && !part.batch.includes(node.previewAssetId)))
  )
    delete next.previewAssetId
  return next
}

export function applyChange(canvas: Canvas, change: Change, defaults?: GPTDefaults): Canvas {
  if (
    canvas.id !== change.canvas ||
    !change.expected ||
    inputsKey(canvas, change.node, defaults) !== change.expected
  )
    return canvas
  const downstream = new Set<string>()
  if (change.invalidate) {
    downstream.add(change.node)
    for (const id of downstream)
      for (const edge of canvas.edges) if (edge.source === id) downstream.add(edge.target)
  }
  const nodes = canvas.nodes.map((node) => {
    if (node.id === change.node) return patchBlock(node, outputOf(change.output))
    if (downstream.has(node.id)) return { ...node, data: { ...node.data, stale: true } }
    return node
  })
  return { ...canvas, nodes }
}

export function mergeFeed(workspace: Workspace, feed: Pick<RunFeed, 'cursor' | 'changes'>): Workspace {
  if (feed.cursor <= (workspace.cursor ?? 0)) return workspace
  let canvases = workspace.canvases
  for (const change of feed.changes) {
    canvases = canvases.map((c) => applyChange(c, change, workspace.gpt))
  }
  return { ...workspace, canvases, cursor: feed.cursor }
}
