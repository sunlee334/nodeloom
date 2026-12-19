import assert from 'node:assert/strict'
import test from 'node:test'
import { estimate, requestPreview } from '../../shared/graph/engine'
import { block, copyGraph, wire } from '../../src/canvas/graph'
import { campaignGraph, shotList, shotPlanGraph } from '../../src/campaign/graph'

const product = { title: '세럼', assetId: 'serum', details: '파란 병 50mL' }
const auto = '파란 병을 보여 주세요'
const manual = '손을 흔들어요'
function campaign() {
  const [one, two] = shotList()
  return campaignGraph({
    product,
    profile: { name: '하늘', appearance: '', assetIds: ['portrait'] },
    shots: [
      { ...one, text: auto, suggested: true },
      { ...two, text: manual },
    ],
    brief: '',
    audience: '',
  })
}

test('a planner never sends a previous product brief after replacement or rewiring', () => {
  const graph = shotPlanGraph(product.assetId, product.title, {
    brief: '',
    audience: '',
    details: product.details,
  })
  const [photo, planner] = graph.nodes
  assert.match(requestPreview(graph, planner.id).text, /파란 병/)
  const options = { scope: 'node' as const, ids: [planner.id] }
  photo.data.assetId = 'shoe'
  assert.doesNotMatch(requestPreview(graph, planner.id).text, /파란 병/)
  assert.throws(() => estimate(graph, options), /촬영안/)
  photo.data.assetId = 'serum'
  assert.equal(estimate(graph, options).requests, 1)
  const other = block('image', 0, 0, { assetId: 'shoe', role: '제품' })
  graph.nodes.push(other)
  graph.edges.push(wire(other, planner.id))
  assert.throws(() => estimate(graph, options), /촬영안/)
  graph.edges.shift()
  assert.throws(() => estimate(graph, options), /촬영안/)
  graph.edges = []
  assert.match(requestPreview(graph, planner.id).warning ?? '', /촬영안/)
})

test('only a suggested shot needs confirmation for a new product, even with ad mode off', () => {
  const graph = copyGraph(campaign())
  const [, photo, , first, second] = graph.nodes
  assert.match(requestPreview(graph, first.id).text, /파란 병을/)
  photo.data.assetId = 'shoe'
  const options = { scope: 'node' as const, ids: [first.id] }
  const blocked = requestPreview(graph, first.id)
  assert.doesNotMatch(blocked.text, /파란 병/)
  assert.equal(blocked.rebindProduct, 'shoe')
  assert.throws(() => estimate(graph, options), /장면 지시/)
  assert.match(requestPreview(graph, second.id).text, /손을 흔들어요/)
  assert.equal(estimate(graph, { ...options, ids: [second.id] }).requests, 1)
  first.data.campaign = false
  assert.throws(() => estimate(graph, options), /장면 지시/)
  first.data.text = '신발을 들어 주세요'
  first.data.shotProductId = blocked.rebindProduct
  assert.match(requestPreview(graph, first.id).text, /신발을/)
  assert.equal(estimate(graph, options).requests, 1)
})

test('reference-free templates drop product-specific AI text and keep custom directions', () => {
  const template = copyGraph(campaign(), undefined, true, false)
  assert.doesNotMatch(JSON.stringify(template), /serum|파란 병/)
  assert.equal(template.nodes.at(-1)?.data.text, manual)
  const planner = shotPlanGraph(product.assetId, product.title, {
    brief: '',
    audience: '',
    details: product.details,
  })
  assert.doesNotMatch(JSON.stringify(copyGraph(planner, undefined, true, false)), /serum|파란 병/)
})

test('extracted AI directions follow the connected product even through a merge before the brief', () => {
  const graph = campaign()
  const [, product, , first, second] = graph.nodes
  const shot = block('prompt', 0, 0, { text: first.data.text, shotProductId: first.data.shotProductId })
  delete first.data.text
  delete first.data.shotProductId
  const merge = block('merge', 0, 0)
  graph.nodes.push(shot, merge)
  graph.edges.unshift(wire(shot, merge.id), wire(merge, first.id))
  assert.match(requestPreview(graph, first.id).text, /파란 병을/)
  assert.equal(estimate(graph, { scope: 'all', ids: [] }).requests, 2)
  product.data.assetId = 'shoe'
  const review = requestPreview(graph, first.id)
  assert.doesNotMatch(review.text, /파란 병/)
  assert.equal(review.rebindProduct, 'shoe')
  assert.throws(() => estimate(graph, { scope: 'node', ids: [first.id] }), /장면 지시/)
  assert.match(requestPreview(graph, second.id).text, /손을 흔들어요/)
})
