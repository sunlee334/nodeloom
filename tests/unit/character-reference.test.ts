import assert from 'node:assert/strict'
import test from 'node:test'
import { estimate, requestPreview, run } from '../../shared/graph/engine.ts'
import { copyGraph } from '../../src/canvas/graph.ts'
import { characterIssue } from '../../src/character/graph.ts'
import {
  decodeTraits,
  fixedPrompt,
  referenceGraph,
  referenceMarkdown,
  referenceResult,
} from '../../src/character/reference.ts'

test('1 to 15 distinct photos are sent in input order as one vision job without asset labels', () => {
  for (const count of [1, 15]) {
    const ids = Array.from({ length: count }, (_, i) => 'private-id-' + i)
    const graph = copyGraph(referenceGraph(ids))
    const node = graph.nodes.at(-1)!
    assert.equal(node.data.character, 'reference')
    assert.equal(node.data.kind, 'analyze')
    const input = requestPreview(graph, node.id)
    assert.deepEqual(input.images, ids)
    assert.equal(input.text, node.data.text)
    assert.doesNotMatch(input.text, /private-id|@/)
    assert.match(input.text, /suggestion/)
    assert.match(input.text, /가슴/)
    assert.match(input.text, /발가락/)
    assert.equal(estimate(graph, { scope: 'all', ids: [] }).requests, 1)
  }
  const hash = 'f'.repeat(64)
  for (const ids of [
    [],
    [''],
    ['a', 'a'],
    ['sample-' + hash, hash],
    Array.from({ length: 16 }, (_, i) => String(i)),
  ]) {
    assert.throws(() => referenceGraph(ids))
  }
})

const evidence = {
  face: { status: 'observed', photos: [1], text: '둥근 턱' },
  eyes: { status: 'conflict', photos: [1, 2], text: '색이 다름', suggestion: '짙은 갈색 눈' },
  feet: { status: 'unknown', photos: [], text: '가려짐', suggestion: '좁은 발볼' },
  marks: { status: 'unknown', photos: [], text: '', suggestion: '추측한 흉터' },
}

test('only supported observations are fixed by default, proposals require separate consent', () => {
  const rows = decodeTraits('```json\n' + JSON.stringify(evidence) + '\n```', 2)!
  const prompt = fixedPrompt(rows)
  assert.match(prompt, /둥근 턱/)
  assert.doesNotMatch(prompt, /다름|갈색|가려짐|발볼|흉터/)
  const choice = rows.find((row) => row.key === 'eyes')!
  choice.selected = true
  choice.suggestion = '연한 갈색'
  const approved = fixedPrompt(rows)
  assert.match(approved, /선택한 추정 설정.*연한 갈색/)
  assert.doesNotMatch(approved, /다름|발볼|가려짐/)
  const markdown = referenceMarkdown(rows)
  assert.match(markdown, /사진 간 차이 · 사진 1, 2/)
  assert.match(markdown, /추정 제안/)
  assert.doesNotMatch(markdown, /추측한 흉터/)
  assert.ok(markdown.replace(/^    /gm, '').endsWith(approved))
  choice.suggestion = 'a'.repeat(2049)
  const long = fixedPrompt(rows)
  assert.ok(long.endsWith(choice.suggestion))
  assert.match(characterIssue({ mode: 'guide', assetIds: ['a'], prompt: long, items: [] }), /2,048/)
})

test('malformed output, unfamiliar statuses and invalid citations never enter the guide', () => {
  for (const raw of ['', 'private', 'null', '[]', '{}', '{"a":"private"}'])
    assert.equal(decodeTraits(raw, 2), undefined)
  for (const value of [
    ...[[], [0], [1, 1], [1.2], ['1'], [3], [1, 3]].map((photos) => ({ status: 'observed', photos })),
    { status: 'conflict', photos: [1] },
    { status: 'unknown', photos: [1] },
    { status: 'maybe', photos: [1] },
  ]) {
    const rows = decodeTraits(
      JSON.stringify({ ...evidence, face: { ...value, text: 'private', suggestion: 'private' } }),
      2,
    )!
    assert.equal(rows.find((row) => row.key === 'face')?.status, 'invalid')
    assert.equal(fixedPrompt(rows), '')
    assert.doesNotMatch(referenceMarkdown(rows), /private/)
  }
})

test('empty and entirely invalid responses need another analysis and cannot become a guide', () => {
  const noEvidence = { eyes: { status: 'observed', text: 'unsupported', photos: [3] } }
  assert.equal(decodeTraits(JSON.stringify(noEvidence), 2), undefined)
  assert.equal(decodeTraits(JSON.stringify(evidence), 0), undefined)
  assert.equal(decodeTraits(JSON.stringify(evidence), 16), undefined)
})

test('actual ordered request signature is required even when the stale flag is missing', async () => {
  const graph = copyGraph(referenceGraph(['front', 'side']))
  const analyzer = graph.nodes.at(-1)!
  const raw = JSON.stringify(evidence)
  await run(
    { ...graph, id: 'c', project: '', name: 'test' },
    { scope: 'node', ids: [analyzer.id] },
    {
      signal: new AbortController().signal,
      phase: () => {},
      job: async () => ({ assets: [], text: raw }),
      patch: (id, data) => Object.assign(graph.nodes.find((node) => node.id === id)!.data, data),
      choose: async () => '',
    },
  )
  assert.deepEqual(referenceResult(graph, analyzer), { id: analyzer.id, images: ['front', 'side'], raw })
  graph.edges.reverse()
  assert.equal(referenceResult(graph, analyzer), undefined)
  graph.edges.reverse()
  for (const changes of [
    { text: 'different' },
    { character: undefined },
    { stale: true },
    { signature: '{}' },
    { signature: undefined },
  ]) {
    assert.equal(referenceResult(graph, { ...analyzer, data: { ...analyzer.data, ...changes } }), undefined)
  }
  graph.nodes[0].data.assetId = 'replacement'
  assert.equal(referenceResult(graph, analyzer), undefined)
})

test('saved analysis accepts the photo names and roles sent with the request until inputs change', async () => {
  const graph = referenceGraph(['front', 'side'])
  const [front, side, analyzer] = graph.nodes
  Object.assign(front.data, { title: '정면 사진', omitLabel: false })
  Object.assign(side.data, { role: '옆모습 참고', omitLabel: false })
  const raw = JSON.stringify({ face: evidence.face })
  await run(
    { ...graph, id: 'c', project: '', name: 'test' },
    { scope: 'node', ids: [analyzer.id] },
    {
      signal: new AbortController().signal,
      phase: () => {},
      job: async ({ prompt }) => {
        assert.match(prompt, /@정면 사진/)
        assert.match(prompt, /옆모습 참고/)
        return { assets: [], text: raw }
      },
      patch: (_, data) => Object.assign(analyzer.data, data),
      choose: async () => '',
    },
  )
  const saved = structuredClone(graph)
  assert.deepEqual(referenceResult(saved, analyzer), { id: analyzer.id, images: ['front', 'side'], raw })
  front.data.title = '새 이름'
  assert.equal(referenceResult(graph, analyzer), undefined)
  const restored = saved.nodes.at(-1)!
  restored.data.text = '다른 분석 지시'
  assert.equal(referenceResult(saved, restored), undefined)
})
