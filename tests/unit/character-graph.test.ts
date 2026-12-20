import assert from 'node:assert/strict'
import test from 'node:test'
import { dependencies, estimate, requestPreview, type RunOptions } from '../../shared/graph/engine.ts'
import { copyGraph } from '../../src/canvas/graph.ts'
import { characterGraph, characterIssue, type CharacterPlan } from '../../src/character/graph.ts'

const all: RunOptions = { scope: 'all', ids: [] }
const create = {
  mode: 'create',
  references: [
    { assetId: 'photo-a', detail: '눈썹 @[눈매] @[' },
    { assetId: 'photo-b', detail: '입매' },
  ],
  prompt: '안경 @[메모]',
  count: 3,
} satisfies CharacterPlan

const change = { ...create, mode: 'change', source: 'original', count: 1 } satisfies CharacterPlan
const guide = {
  mode: 'guide',
  assetIds: ['approved-front', 'approved-side'],
  prompt: '승인한 외형 @[설정]',
  items: [
    { id: 'a', group: '기준', title: '정면', text: '정면 사진만', ratio: '2:3' },
    { id: 'b', group: '비교', title: '측면', text: '측면 비교만 @[예시]', ratio: '3:2' },
  ],
} satisfies CharacterPlan

test('create mixes selected cues into one new person without locking the reference faces', () => {
  const graph = copyGraph(characterGraph({ ...create, source: 'unused' }))
  const generator = graph.nodes.find((node) => node.data.kind === 'generate')!
  const { images, text } = requestPreview(graph, generator.id)
  assert.deepEqual(images, ['photo-a', 'photo-b'])
  assert.match(text, /새로운 가상 성인 한 명/)
  assert.match(text, /정면 상반신/)
  assert.match(text, /이미지 1 · 인물\) 눈썹 @\[눈매\]/)
  assert.match(text, /이미지 2 · 인물\) 입매/)
  assert.match(text, /안경 @\[메모\]/)
  assert.doesNotMatch(text, /얼굴 기준은|같은 성인|photo-a|photo-b|unused|@\[[0-9a-f-]{36}\]/)
  const plan = estimate(graph, all)
  assert.equal(plan.images, 3)
  assert.equal(plan.requests, 1)
  generator.data.batch = ['one', 'two', 'three']
  const output = graph.nodes.find((node) => node.data.kind === 'output')!
  assert.deepEqual(requestPreview(graph, output.id).images, ['one', 'two', 'three'])
})

test('change keeps the source composition separate from the new appearance and instructions', () => {
  const graph = copyGraph(characterGraph(change))
  const generator = graph.nodes.find((node) => node.data.kind === 'generate')!
  const { images, text } = requestPreview(graph, generator.id)
  assert.deepEqual(images, ['original', 'photo-a', 'photo-b'])
  assert.match(text, /이미지 1 · 구도\).*교체/)
  assert.match(text, /얼굴과 체형은 섞지/)
  assert.match(text, /이미지 2 · 인물\) 눈썹 @\[눈매\]/)
  assert.match(text, /이미지 3 · 인물\) 입매/)
  assert.match(text, /안경 @\[메모\]/)
  assert.doesNotMatch(text, /얼굴 기준은|같은 성인|정면 상반신/)
  assert.equal(estimate(graph, all).images, 1)
})

test('change retains the source orientation without using an appearance photo for framing', () => {
  const ratio = (plan: CharacterPlan, width: number, height: number) =>
    characterGraph(plan, { width, height }).nodes.find((n) => n.data.kind === 'generate')!.data.ratio
  assert.equal(ratio(change, 1536, 1024), '3:2')
  assert.equal(ratio(change, 625, 625), '1:1')
  assert.equal(ratio(change, 1024, 1536), '2:3')
  assert.equal(ratio(create, 1536, 1024), '2:3')
})

test('guide branches share only approved references and traits, and each output runs independently', () => {
  const graph = copyGraph(characterGraph(guide))
  const generators = graph.nodes.filter((node) => node.data.kind === 'generate')
  const outputs = graph.nodes.filter((node) => node.data.kind === 'output')
  assert.equal(generators.length, 2)
  assert.equal(outputs.length, 2)
  assert.equal(estimate(graph, all).requests, 2)
  for (const [index, generator] of generators.entries()) {
    const { images, text } = requestPreview(graph, generator.id)
    assert.deepEqual(images, guide.assetIds)
    assert.match(text, /얼굴 기준은 이미지 1, 2이다/)
    assert.match(text, /승인한 외형 @\[설정\]/)
    assert.match(text, /비율.*골반.*팔다리/)
    assert.ok(text.includes(guide.items[index].text))
    assert.ok(!text.includes(guide.items[1 - index].text))
    assert.equal(generator.data.ratio, guide.items[index].ratio)
    const until: RunOptions = { scope: 'until', ids: [outputs[index].id] }
    assert.equal(estimate(graph, until).requests, 1)
    assert.ok(dependencies(graph, until).some((step) => step.id === generator.id))
  }
})

test('plan limits prevent empty inputs, aliases and incomplete changes before graph creation', () => {
  const hash = 'a'.repeat(64)
  const ids = Array.from({ length: 17 }, (_, index) => String(index))
  const references = ids.map((assetId) => ({ assetId, detail: '가'.repeat(300) }))
  const prompt = '나'.repeat(2048)
  const valid: CharacterPlan[] = [
    { ...create, references: references.slice(0, 1), prompt: '' },
    { ...create, references: references.slice(0, 16), prompt },
    { ...change, references: references.slice(0, 15), prompt },
    { ...guide, assetIds: ids.slice(0, 15), prompt },
  ]
  for (const plan of valid) {
    assert.equal(characterIssue(plan), '')
    assert.ok(estimate(characterGraph(plan), all).requests)
  }
  const invalid: CharacterPlan[] = [
    { ...create, references: [] },
    { ...create, references },
    { ...create, references: [{ assetId: 'bad', detail: '가'.repeat(301) }] },
    { ...create, references: [{ assetId: ' ', detail: '' }] },
    { ...create, references: [create.references[0], create.references[0]] },
    ...[0, 4, 1.5, NaN].map((count) => ({ ...create, count })),
    { ...change, source: undefined },
    { ...change, references: [] },
    { ...change, references: references.slice(0, 16) },
    { ...change, source: hash, references: [{ assetId: 'sample-' + hash, detail: '' }] },
    { ...change, prompt: '  ' },
    { ...guide, assetIds: [] },
    { ...guide, assetIds: ids.slice(0, 16) },
    { ...guide, assetIds: [hash, 'sample-' + hash] },
    { ...guide, items: [] },
    { ...guide, prompt: prompt + '!' },
  ]
  for (const plan of invalid) {
    assert.ok(characterIssue(plan))
    assert.throws(() => characterGraph(plan))
  }
})

test('only the approved identity and selected reference shots carry over to a single new scene', () => {
  const previous = copyGraph(characterGraph(guide))
  const prompt = previous.nodes.find(({ data }) => data.kind === 'prompt')!.data.text!
  assert.equal(prompt, guide.prompt)
  const scene = {
    mode: 'scene',
    assetIds: ['chosen-face', 'chosen-body'],
    prompt,
    scene: '카페에서 비를 바라보는 모습 @[새 설정]',
  } as const
  const plan = { ...scene, assetIds: [...scene.assetIds] }
  const graph = copyGraph(characterGraph(plan))
  const generator = graph.nodes.find(({ data }) => data.kind === 'generate')!
  const input = requestPreview(graph, generator.id)
  assert.equal(generator.data.character, 'scene')
  assert.deepEqual(input.images, scene.assetIds)
  assert.ok(input.text.includes(guide.prompt))
  assert.ok(input.text.includes(scene.scene))
  assert.match(input.text, /같은 성인|동일한 인물/)
  assert.match(input.text, /얼굴 기준은 이미지 1, 2이다/)
  assert.doesNotMatch(input.text, /정면 사진만|측면 비교만|새로운 가상|approved-front/)
  assert.equal(estimate(graph, all).requests, 1)
  for (const scene of ['', '  ', 'a'.repeat(2049)]) {
    assert.throws(() => characterGraph({ ...plan, scene }))
  }
  assert.throws(() => characterGraph({ ...plan, assetIds: [] }))
})
