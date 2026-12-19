import test from 'node:test'
import assert from 'node:assert/strict'
import { copyGraph, block, wire } from '../../src/canvas/graph'
import { requestPreview } from '../../shared/graph/engine'
import {
  campaignGraph,
  productAnalysis,
  productAnalysisGraph,
  shotList,
  shotPlanGraph,
  shotPlan,
} from '../../src/campaign/graph'

const brand = { id: 'brand-id', name: 'Luna', style: '푸른빛 간접 조명 @[night]' }
const product = { assetId: 'pack', title: '로션', details: '용기 정면\n유리병 @[label]' }
const brief = { brief: '봄맞이 출시', audience: '자전거 여행자', style: brand.style }

test('a saved brand contributes a literal editable direction to each shot, independent of future edits', () => {
  const preset = { ...brand }
  const graph = copyGraph(
    campaignGraph({
      ...brief,
      style: preset.style,
      product,
      profile: { name: '하늘', appearance: '', assetIds: ['person'] },
      shots: shotList(),
    }),
  )
  preset.style = '다른 브랜드'
  for (const shot of graph.nodes.filter((n) => n.data.kind === 'generate')) {
    const input = requestPreview(graph, shot.id)
    assert.ok(input.text.includes(brand.style), input.text)
    assert.deepEqual(input.images, ['person', 'pack'])
  }
})

test('arbitrary analyzers on the same product cannot provide a product description', () => {
  const graph = productAnalysisGraph('pack', '로션')
  const [image, product] = graph.nodes
  product.data.resultText = '유리병'
  const other = block('analyze', 0, 400, { resultText: '제품 설명이 아닌 결과' })
  graph.nodes.push(other)
  graph.edges.push(wire(image, other.id))
  assert.equal(productAnalysis(graph, 'pack'), '유리병')
})

const input = { ...brief, details: product.details }
const suggestions = {
  lifestyle: '공원에서',
  studio: '밝은 스튜디오',
  selfie: '셀카',
  use: '사용',
  banner: '가로',
}

test('a shot plan applies only to its single product and the unchanged campaign brief', () => {
  const graph = copyGraph(shotPlanGraph(product.assetId, product.title, input))
  const [image, node] = graph.nodes
  const preview = requestPreview(graph, node.id)
  assert.deepEqual(preview.images, ['pack'])
  for (const part of ['용기 정면', '유리병 @[label]', brief.brief, brief.audience, brief.style]) {
    assert.ok(preview.text.includes(part), preview.text)
  }
  node.data.resultText = JSON.stringify(suggestions)
  assert.deepEqual(shotPlan(graph, 'pack', input)?.shots, suggestions)
  assert.equal(productAnalysis(graph, 'pack'), undefined)
  assert.equal(shotPlan(graph, 'other', input), undefined)
  for (const key of ['details', 'brief', 'audience', 'style']) {
    assert.equal(shotPlan(graph, 'pack', { ...input, [key]: '다름' }), undefined)
  }
  node.data.stale = true
  assert.equal(shotPlan(graph, 'pack', input), undefined)
  node.data.stale = false
  const extra = block('image', 0, 400, { assetId: 'other' })
  graph.nodes.push(extra)
  graph.edges.push(wire(extra, node.id))
  assert.equal(shotPlan(graph, 'pack', input), undefined)
  graph.edges.pop()
  image.data.assetId = 'other'
  assert.equal(shotPlan(graph, 'pack', input), undefined)
})

test('the director rejects unsafe or incomplete suggestions without importing arbitrary keys', () => {
  const graph = shotPlanGraph(product.assetId, product.title, input)
  const analyzer = graph.nodes[1]
  for (const raw of [
    'sorry',
    'null',
    '[]',
    '{"lifestyle":"한 장면"}',
    JSON.stringify({ ...suggestions, studio: '   ' }),
    JSON.stringify({ ...suggestions, studio: 1 }),
    JSON.stringify({ ...suggestions, studio: 'x'.repeat(2049) }),
    JSON.stringify({ ...suggestions, extra: 'another' }),
  ]) {
    analyzer.data.resultText = raw
    assert.equal(shotPlan(graph, 'pack', input)?.shots, null)
  }
  analyzer.data.resultText = ['```json', JSON.stringify(suggestions), '```'].join('\n')
  assert.deepEqual(shotPlan(graph, 'pack', input)?.shots, suggestions)
})
