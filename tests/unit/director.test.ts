import test from 'node:test'
import assert from 'node:assert/strict'
import { upsertProfile } from '../../src/character/profiles'
import { block, copyGraph, wire } from '../../src/canvas/graph'
import { estimate, invalidate, requestPreview } from '../../shared/graph/engine'
import {
  campaignGraph,
  portraitGraph,
  productAnalysis,
  productAnalysisGraph,
  shotList,
} from '../../src/campaign/graph'

test('a draft missing from the workspace can be saved again and retries retain its position and id', () => {
  const draft = { id: 'draft', name: '하늘', appearance: '단발', assetIds: ['portrait'] }
  const other = { ...draft, id: 'other', name: '새벽' }
  const saved = upsertProfile([other], draft)
  assert.deepEqual(saved, [other, draft])
  const revised = { ...draft, appearance: '긴 머리' }
  const profiles = upsertProfile([...saved, { ...other, id: 'last' }], revised)
  assert.deepEqual(profiles, [other, revised, { ...other, id: 'last' }])
  assert.equal(profiles[1], revised)
  assert.equal(saved[1], draft)
})

test('an editable portrait starter makes three fictional adult candidates without consuming references', () => {
  const graph = portraitGraph('짧은 머리 @[hair]')
  assert.equal(graph.nodes.length, 1)
  const portrait = graph.nodes[0]
  assert.equal(portrait.data.kind, 'generate')
  const preview = requestPreview(graph, portrait.id)
  assert.deepEqual(preview.images, [])
  assert.match(preview.text, /성인 가상 인플루언서/)
  assert.ok(preview.text.includes('짧은 머리 @[hair]'))
  assert.equal(estimate(graph, { scope: 'all', ids: [] }).images, 3)
})

test('a campaign copies profile photos, attaches literal directions to every shot and clears product details without originals', () => {
  const profile = { name: '하늘', appearance: '단발 @[hair]', assetIds: ['front', 'side'] }
  const product = { assetId: 'pack', title: '로션', details: '유리병 @[label]' }
  const shots = shotList()
  shots[1].text = '수정한 장면 @[scene]'
  const graph = copyGraph(
    campaignGraph({ profile, product, shots, brief: '신제품 @[ad]', audience: '여행객 @[group]' }),
  )
  profile.appearance = '새 외형'
  profile.assetIds.pop()
  product.details = '다른 제품'
  shots[1].text = '새 지시'
  const ads = graph.nodes.filter((n) => n.data.kind === 'generate')
  assert.equal(ads.length, 5)
  assert.equal(new Set(ads.map((n) => n.position.x)).size, 2)
  assert.equal(estimate(graph, { scope: 'all', ids: [] }).requests, 5)
  assert.equal(ads.at(-1)?.data.ratio, '3:2')
  for (const ad of ads) {
    const preview = requestPreview(graph, ad.id)
    assert.deepEqual(preview.images, ['front', 'side', 'pack'])
    for (const phrase of ['단발 @[hair]', '신제품 @[ad]', '여행객 @[group]', '유리병 @[label]']) {
      assert.equal(preview.text.split(phrase).length - 1, 1, preview.text)
    }
  }
  assert.ok(requestPreview(graph, ads[1].id).text.includes('수정한 장면 @[scene]'))
  const image = graph.nodes.find((n) => n.data.role === '제품')!
  assert.equal(
    copyGraph(graph, undefined, true, true).nodes.find((n) => n.data.role === '제품')?.data.product?.details,
    '유리병 @[label]',
  )
  const template = copyGraph(graph, undefined, true, false)
  assert.ok(template.nodes.every((n) => !n.data.product && !n.data.assetId))
  image.data.assetId = 'replacement'
  for (const ad of ads) {
    const preview = requestPreview(graph, ad.id)
    assert.deepEqual(preview.images, ['front', 'side', 'replacement'])
    assert.doesNotMatch(preview.text, /유리병/)
  }
})

test('only current analysis with one input matching the chosen product can be reviewed', () => {
  const graph = productAnalysisGraph('pack', '로션')
  const [image, analysis] = graph.nodes
  const input = requestPreview(graph, analysis.id)
  assert.deepEqual(input.images, ['pack'])
  assert.match(input.text, /로고와 라벨/)
  assert.equal(productAnalysis(graph, 'pack'), undefined)
  analysis.data.resultText = '갈색 유리병'
  assert.equal(productAnalysis(graph, 'pack'), '갈색 유리병')
  assert.equal(productAnalysis(graph, 'other'), undefined)
  const replaced = invalidate(graph, [image.id])
  replaced.nodes[0].data.assetId = 'other'
  assert.equal(productAnalysis(replaced, 'other'), undefined)
  const extra = block('image', 0, 0, { assetId: 'other' })
  graph.nodes.push(extra)
  graph.edges.push(wire(extra, analysis.id))
  assert.equal(productAnalysis(graph, 'pack'), undefined)
})
