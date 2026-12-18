import type { XYPosition, Edge } from '@xyflow/react'
import { api, uid } from './api'
import type { Block, Graph, Data, Kind, Canvas } from './model'
export const labels: Record<Kind, string> = {
  image: 'Image',
  prompt: 'Prompt',
  generate: 'Image Generator',
  assistant: 'AI Assistant',
  analyze: 'Image Analyzer',
  merge: 'Text Merge',
  upscale: 'Upscaler',
  compare: 'Compare',
  output: 'Output',
  note: 'Note',
  group: 'Group',
}
export const descriptions: Record<Kind, string> = {
  image: '참조 이미지',
  prompt: '프롬프트 입력',
  generate: '이미지 생성 및 편집',
  assistant: '프롬프트 다듬기',
  analyze: '이미지 분석',
  merge: '텍스트 합치기',
  compare: '시안 비교',
  upscale: '로컬 2배 확대',
  output: '원본 다운로드',
  note: '메모',
  group: '선택 영역 그룹화',
}
export const isText = (k: Kind) => ['prompt', 'assistant', 'analyze', 'merge'].includes(k)
export function block(kind: Kind, x: number, y: number, change: Partial<Data> = {}): Block {
  const opts: Partial<Data> =
    kind === 'generate' ? { mode: 'auto', ratio: '1:1', count: 1, quality: 'medium' } : {}
  return {
    id: uid(),
    type: 'block',
    position: { x, y },
    data: { kind, title: labels[kind], ...opts, ...change },
  }
}
export function wire(from: Block, target: string): Edge {
  return {
    id: uid(),
    source: from.id,
    target,
    style: { stroke: isText(from.data.kind) ? '#81d9bc' : '#ad95ff', strokeWidth: 1.8 },
  }
}
export function empty(project: string, name: string): Canvas {
  return { id: uid(), project, name, nodes: [], edges: [] }
}
export async function example() {
  const refs = await Promise.all(
    ['model', 'alps', 'glacier', 'ridge'].map(async (key, i) => {
      const r = await fetch('/examples/' + key + '.webp')
      if (!r.ok) throw new Error('예제 사진을 불러오지 못했습니다.')
      return api.upload(
        new File([await r.blob()], ['모델', '알프스', '알파인 룩 01', '알파인 룩 02'][i] + '.webp', {
          type: 'image/webp',
        }),
        true,
      )
    }),
  )
  const [portrait, alps, look, alt] = refs
  const model = block('image', 0, 0, { assetId: portrait.id, title: '모델', role: '인물' })
  const place = block('image', 0, 359, { assetId: alps.id, title: '알프스', role: '배경' })
  const prompt = block('prompt', 384, 236, {
    text:
      '@[' +
      model.id +
      '] 에게 레드 셸 재킷과 선글라스를 입혀줘. @[' +
      place.id +
      '] 의 눈부신 설산을 배경으로, 선명한 자연광이 담긴 아웃도어 화보.',
  })
  const gen = block('generate', 805, 30, {
    sample: true,
    count: 2,
    selected: look.id,
    history: [look.id, alt.id],
    batch: [look.id, alt.id],
  })
  return {
    refs,
    canvas: {
      ...empty('내 프로젝트', '알파인 룩북'),
      nodes: [model, place, prompt, gen],
      edges: [wire(model, prompt.id), wire(place, prompt.id), wire(prompt, gen.id)],
    },
  }
}
export const unselect = (n: Block): Block => (n.selected ? { ...n, selected: false } : n)
export function selection(g: Graph) {
  const sel = g.nodes.filter((n) => n.selected)
  const parents = new Set(sel.map((n) => n.id))
  return g.nodes.filter((n) => n.selected || (n.parentId && parents.has(n.parentId)))
}
export function subset(g: Graph, chosen: Block[]): Graph {
  const ids = new Set(chosen.map((n) => n.id))
  return {
    nodes: chosen.map((n) => (n.parentId && !ids.has(n.parentId) ? detach(n, g) : n)),
    edges: g.edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
  }
}
export function detach(n: Block, g: Graph): Block {
  const offset = g.nodes.find((p) => p.id === n.parentId)?.position ?? { x: 0, y: 0 }
  return {
    ...n,
    parentId: undefined,
    hidden: false,
    position: { x: n.position.x + offset.x, y: n.position.y + offset.y },
  }
}
export function copyGraph(
  g: Graph,
  delta: XYPosition = { x: 0, y: 0 },
  asTemplate = false,
  keepRefs = true,
): Graph {
  const ids = new Map(g.nodes.map((n) => [n.id, uid()]))
  const nodes = g.nodes.map((n): Block => {
    const data = { ...n.data }
    if (data.text)
      data.text = data.text.replace(/@\[([^\]]+)\]/g, (_, id) => '@[' + (ids.get(id) ?? id) + ']')
    if (asTemplate) {
      for (const k of ['batch', 'selected', 'history', 'signature', 'partial', 'stale', 'resultText', 'sample'] as const)
        delete data[k]
      if (!keepRefs) delete data.assetId
    }
    const parentId = ids.get(n.parentId ?? '')
    return {
      ...n,
      dragging: false,
      id: ids.get(n.id)!,
      parentId,
      data,
      selected: !parentId,
      position: parentId ? n.position : { x: n.position.x + delta.x, y: n.position.y + delta.y },
    }
  })
  return {
    nodes,
    edges: g.edges.map((e) => ({
      ...e,
      selected: false,
      id: uid(),
      source: ids.get(e.source)!,
      target: ids.get(e.target)!,
    })),
  }
}
export function group(g: Graph): Graph {
  const items = g.nodes.filter((n) => n.selected && !n.parentId && n.data.kind !== 'group')
  if (items.length === 0)
    return { ...g, nodes: [{ ...block('group', 0, 0), style: { width: 440, height: 390 } }, ...g.nodes] }
  const x = Math.min(...items.map((n) => n.position.x)) - 32,
    y = Math.min(...items.map((n) => n.position.y)) - 65
  const width = Math.max(...items.map((n) => n.position.x + (n.measured?.width ?? 300))) - x + 32
  const height = Math.max(...items.map((n) => n.position.y + (n.measured?.height ?? 300))) - y + 32
  const parent = { ...block('group', x, y), style: { width, height }, selected: true }
  const nodes = g.nodes.map((n) =>
    items.includes(n)
      ? { ...n, parentId: parent.id, selected: false, position: { x: n.position.x - x, y: n.position.y - y } }
      : unselect(n),
  )
  return { ...g, nodes: [parent, ...nodes] }
}
export async function arrange(g: Graph): Promise<Graph> {
  const { graphlib, layout } = await import('@dagrejs/dagre')
  const dag = new graphlib.Graph()
    .setGraph({ rankdir: 'LR', ranksep: 138, nodesep: 55 })
    .setDefaultEdgeLabel(() => ({}))
  for (const n of g.nodes)
    if (!n.parentId) dag.setNode(n.id, { width: n.measured?.width ?? 300, height: n.measured?.height ?? 300 })
  const top = (id: string) => g.nodes.find((n) => n.id === id)?.parentId ?? id
  for (const e of g.edges) if (top(e.target) !== top(e.source)) dag.setEdge(top(e.source), top(e.target))
  layout(dag)
  return {
    ...g,
    nodes: g.nodes.map((n) => {
      if (n.parentId) return n
      const { x, y, width, height } = dag.node(n.id)
      return { ...n, position: { x: x - width / 2, y: y - height / 2 } }
    }),
  }
}
