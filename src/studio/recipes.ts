import { isBatchSource, restoredSignature } from '../canvas/engine'
import { block, wire } from '../canvas/graph'
import type { Recipe, RunSnapshot } from '../../shared/history'
import { mentionIds } from '../canvas/mentions'
import type { Canvas, Graph, Job } from '../../shared/model'

function settings(job: Job): Graph {
  const references = job.images.map((assetId, i) =>
    block('image', 0, i * 360, { title: '참조 ' + (i + 1), assetId, omitLabel: true }),
  )
  const target = block(job.kind, references.length ? 380 : 0, 0, { text: job.prompt })
  const literals = mentionIds(target.data)
  if (literals.length) target.data.literalMentions = literals
  target.id = job.node
  return { nodes: [...references, target], edges: references.map((source) => wire(source, target.id)) }
}

function inputSources({ edges }: Graph) {
  const sources = new Map<string, string[]>()
  for (const { source, target } of edges) {
    if (!sources.has(target)) sources.set(target, [])
    sources.get(target)!.push(source)
  }
  return sources
}

export function latestInputNodes(saved: Graph, source: Graph) {
  const nodes = new Map(source.nodes.map((node) => [node.id, node]))
  const before = inputSources(saved)
  const after = inputSources(source)
  for (const { id, data, parentId } of saved.nodes) {
    const current = nodes.get(id)
    if (!current || current.data.kind !== data.kind || current.parentId !== parentId) return
    const expected = before.get(id) ?? []
    const actual = after.get(id) ?? []
    if (expected.length !== actual.length || expected.some((input, i) => input !== actual[i])) return
  }
  return nodes
}

export function restoreGraph(
  { job, outputs }: Recipe,
  assetId: string,
  snapshot?: RunSnapshot,
  latest?: Canvas,
): Graph {
  if (!outputs.includes(assetId) || (job.kind !== 'generate' && job.kind !== 'upscale'))
    throw new Error('이 작업의 이미지 결과를 찾을 수 없습니다.')
  if (latest && (!snapshot || latest.id !== job.canvas))
    throw new Error('생성한 원본 Canvas에서만 최신 입력을 가져올 수 있습니다.')

  const graph = snapshot ? structuredClone(snapshot.graph) : settings(job)
  const target = graph.nodes.find((node) => node.id === job.node)
  if (!target || target.data.kind !== job.kind) throw new Error('생성 당시의 노드를 찾을 수 없습니다.')

  const current = latest && latestInputNodes(graph, latest)
  if (latest && !current)
    throw new Error('원본의 노드나 연결이 변경되었습니다. 생성 당시의 값으로 복원해 주세요.')
  for (const node of graph.nodes) {
    if (current && node !== target && node.data.kind !== 'group')
      node.data = structuredClone(current.get(node.id)!.data)
    delete node.data.partial
  }

  const data = target.data
  delete data.pinnedInput
  if (snapshot?.lane) {
    const { node, asset } = snapshot.lane
    const source = graph.nodes.find((n) => n.id === node)?.data
    if (!source || (!latest && !isBatchSource(source)))
      throw new Error('사용한 입력 이미지를 찾을 수 없습니다.')
    if (isBatchSource(source)) {
      const selected = latest ? (source.selected ?? source.batch?.[0]) : asset
      if (!selected || !source.batch?.includes(selected))
        throw new Error('사용한 입력 이미지를 찾을 수 없습니다.')
      source.selected = selected
      data.pinnedInput = selected
    }
  }

  delete data.signature
  delete data.sample
  data.stale = !!latest
  data.model = job.model
  if (job.kind === 'generate') {
    data.count = job.count
    data.quality = job.quality
    data.ratio = job.ratio
  }
  data.selected = assetId
  data.batch = data.mode === 'all' || data.kind === 'upscale' ? [assetId] : [...outputs]
  data.history = [...outputs]

  if (!latest) {
    const signature = restoredSignature(graph, target, job)
    if (outputs.length === (job.count ?? 1)) data.signature = signature
    else data.stale = true
  }
  return graph
}
