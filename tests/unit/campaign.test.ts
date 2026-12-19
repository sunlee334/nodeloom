import test from 'node:test'
import assert from 'node:assert/strict'
import { block, copyGraph, empty, wire } from '../../src/canvas/graph'
import { estimate, requestPreview, run } from '../../shared/graph/engine'
import { restoreGraph } from '../../src/studio/recipes'
import type { RunJob } from '../../shared/history'
import type { Asset, Graph } from '../../shared/model'

function dispatch(graph: Graph, id: string, jobs: RunJob[]) {
  return run(
    { ...empty('ads', 'test'), ...graph },
    { scope: 'node', ids: [id] },
    {
      signal: new AbortController().signal,
      phase() {},
      patch() {},
      async job(job) {
        jobs.push(job)
        return { assets: [{ id: 'out' } as Asset] }
      },
      async choose() {
        throw Error('unexpected selection')
      },
    },
  )
}

test('ad rules follow actual image numbers in each request and only preserve enabled features', async () => {
  const person = block('image', 0, 0, { title: '지수', role: '인물', assetId: 'portrait' })
  const product = block('image', 0, 0, {
    title: '세럼',
    role: '제품',
    assetId: 'pack',
    preserve: { color: false },
  })
  const style = block('image', 0, 0, { title: '무드', role: '화풍', assetId: 'style' })
  const batch = block('generate', 0, 0, { batch: ['a', 'pack'], mode: 'all' })
  const prompt = block('prompt', 0, 0, { text: '@[' + person.id + ']의 광고' })
  const gen = block('generate', 0, 0, { text: '스튜디오', campaign: true, guidance: undefined })
  const graph = {
    nodes: [person, product, style, batch, prompt, gen],
    edges: [
      wire(batch, gen.id),
      wire(person, prompt.id),
      wire(prompt, gen.id),
      wire(product, gen.id),
      wire(style, gen.id),
    ],
  }
  const first = requestPreview(graph, gen.id)
  const second = requestPreview(graph, gen.id, 1)
  assert.deepEqual(first.images, ['a', 'portrait', 'pack', 'style'])
  assert.deepEqual(second.images, ['pack', 'portrait', 'style'])
  assert.match(first.text, /지수 \(이미지 2 · 인물\).*인물만 참조/)
  assert.match(first.text, /얼굴 기준은 이미지 2이다.*얼굴 골격/)
  assert.doesNotMatch(first.text, /피부 결/)
  assert.match(first.text, /세럼 \(이미지 3 · 제품\).*형태.*로고/)
  assert.match(second.text, /세럼 \(이미지 1 · 제품\).*형태.*로고/)
  assert.doesNotMatch(second.text, /제품의 색상/)
  assert.match(second.text, /무드 \(이미지 3 · 화풍\).*조명/)
  const jobs: RunJob[] = []
  await dispatch(graph, gen.id, jobs)
  assert.deepEqual(
    jobs.map(({ prompt, images }) => ({ text: prompt, images })),
    [first, second].map(({ text, images }) => ({ text, images })),
  )
  const restored = restoreGraph(
    { job: jobs[0], outputs: ['out'], created: 0, cost: null, hasGraph: false },
    'out',
  )
  assert.equal(requestPreview(restored, gen.id).text, first.text)
  person.data.preserve = { identity: false }
  assert.doesNotMatch(requestPreview(graph, gen.id).text, /얼굴 기준|얼굴 골격/)
  gen.data.campaign = false
  assert.equal(
    requestPreview(graph, gen.id).text,
    '@지수 (이미지 2 · 인물)의 광고\n스튜디오\n@세럼 (이미지 3 · 제품)\n@무드 (이미지 4 · 화풍)',
  )
})

test('ad identity combines only enabled angles of one person and follows request numbering', async () => {
  const batch = block('generate', 0, 0, { batch: ['table', 'pack'], mode: 'all' })
  const product = block('image', 0, 0, { role: 'Product', assetId: 'pack' })
  const front = block('image', 0, 0, { role: 'Face', assetId: 'front' })
  const extra = block('image', 0, 0, { role: '얼굴', assetId: 'extra', preserve: { identity: false } })
  const side = block('image', 0, 0, { role: 'Person', assetId: 'side' })
  const duplicate = block('image', 0, 0, { role: '인물', assetId: 'front' })
  const inputs = [batch, product, front, extra, side, duplicate]
  const gen = block('generate', 0, 0, { text: '광고', campaign: true })
  const graph = { nodes: [...inputs, gen], edges: inputs.map((node) => wire(node, gen.id)) }
  const jobs: RunJob[] = []
  await dispatch(graph, gen.id, jobs)
  assert.match(jobs[0].prompt, /얼굴 기준은 이미지 3, 5이다/)
  assert.match(jobs[1].prompt, /얼굴 기준은 이미지 2, 4이다/)
  for (const { prompt } of jobs) {
    assert.equal(prompt.match(/얼굴 기준/g)?.length, 1)
    assert.equal(prompt.match(/얼굴 골격/g)?.length, 1)
    assert.equal(prompt.match(/피부 결/g)?.length, 1)
    assert.match(prompt, /한 사람을 여러 각도/)
    assert.doesNotMatch(prompt, /여러 인물|각 인물/)
  }
  const preview = () => requestPreview(graph, gen.id).text
  gen.data.guidance = { facePriority: false, naturalPhoto: true }
  assert.doesNotMatch(preview(), /얼굴 기준|얼굴 골격|여러 각도/)
  assert.match(preview(), /제품의 색상/)
  assert.match(preview(), /피부 결/)
  gen.data.guidance = { facePriority: true, naturalPhoto: false }
  side.data.preserve = { identity: false }
  assert.match(preview(), /얼굴 기준은 이미지 3이다/)
  assert.doesNotMatch(preview(), /여러 각도|피부 결/)
  gen.data.campaign = false
  assert.match(preview(), /얼굴 기준은 이미지 3, 4, 5이다.*각 인물/)
  assert.doesNotMatch(preview(), /제품의 색상|여러 각도/)
})

test('an ad cannot assign the same original to both person and product', async () => {
  const person = block('image', 0, 0, { role: '인물', assetId: 'portrait' })
  const product = block('image', 0, 0, { role: '제품', assetId: 'portrait' })
  const ad = block('generate', 0, 0, { text: '새 광고', campaign: true })
  const graph = { nodes: [person, product, ad], edges: [wire(person, ad.id), wire(product, ad.id)] }
  const jobs: RunJob[] = []
  const warning = /인물과 제품.*서로 다른/
  assert.match(requestPreview(graph, ad.id).warning ?? '', warning)
  assert.throws(() => estimate(graph, { scope: 'all', ids: [] }), warning)
  await assert.rejects(dispatch(graph, ad.id, jobs), warning)
  assert.equal(jobs.length, 0)

  product.data.assetId = 'pack'
  assert.equal(requestPreview(graph, ad.id).warning, undefined)
  await dispatch(graph, ad.id, jobs)
  assert.deepEqual(jobs[0].images, ['portrait', 'pack'])

  ad.data.campaign = false
  product.data.assetId = 'portrait'
  await dispatch(graph, ad.id, jobs)
  assert.deepEqual(jobs[1].images, ['portrait'])
})

test('typed product roles preserve the original label while applying ad instructions', () => {
  const person = block('image', 0, 0, { role: 'Face', assetId: 'portrait' })
  const product = block('image', 0, 0, { assetId: 'pack' })
  const ad = block('generate', 0, 0, { text: '새 광고', campaign: true })
  const graph = { nodes: [person, product, ad], edges: [wire(product, ad.id), wire(person, ad.id)] }
  for (const role of ['product', ' Product ']) {
    product.data.role = role
    const preview = requestPreview(graph, ad.id)
    assert.equal(preview.warning, undefined)
    assert.ok(preview.text.includes(`이미지 1 · ${role}) 제품만 참조`))
  }
})

test('an analyzer description cannot substitute for an original product in an ad', async () => {
  const person = block('image', 0, 0, { role: '인물', assetId: 'person' })
  const product = block('image', 0, 0, { role: '제품', assetId: 'pack' })
  const analyzer = block('analyze', 0, 0, { resultText: '파란색 용기' })
  const ad = block('generate', 0, 0, { text: '새 광고', campaign: true })
  const graph = {
    nodes: [person, product, analyzer, ad],
    edges: [wire(person, ad.id), wire(product, analyzer.id), wire(analyzer, ad.id)],
  }
  const jobs: RunJob[] = []
  assert.throws(() => estimate(graph, { scope: 'all', ids: [] }), /제품/)
  await assert.rejects(dispatch(graph, ad.id, jobs), /제품/)
  assert.equal(jobs.length, 0)
  graph.edges.push(wire(product, ad.id))
  await dispatch(graph, ad.id, jobs)
  assert.deepEqual(jobs[0].images, ['person', 'pack'])
  person.data.role = '조명'
  await assert.rejects(dispatch(graph, ad.id, jobs), /인물/)
})

test('copying an ad and exchanging its product keeps the shared person and both scenes', async () => {
  const { campaignGraph } = await import('../../src/campaign/graph')
  const copy = copyGraph(campaignGraph(), undefined, true, true)
  const person = copy.nodes.find((n) => n.data.role === '인물')!
  const product = copy.nodes.find((n) => n.data.role === '제품')!
  const shots = copy.nodes.filter((n) => n.data.kind === 'generate')
  assert.equal(shots.length, 2)
  assert.notEqual(shots[0].data.text, shots[1].data.text)
  assert.throws(() => estimate(copy, { scope: 'all', ids: [] }), /인물/)
  person.data.assetId = 'face'
  product.data.assetId = 'old'
  assert.equal(estimate(copy, { scope: 'all', ids: [] }).requests, 2)
  product.data.assetId = 'new'
  for (const shot of shots) {
    const preview = requestPreview(copy, shot.id)
    assert.deepEqual(preview.images, ['face', 'new'])
    assert.match(preview.text, /제품의 색상/)
  }
})
