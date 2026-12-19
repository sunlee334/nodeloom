import assert from 'node:assert/strict'
import test from 'node:test'
import { estimate, inputs, run, type RunOptions } from '../../shared/graph/engine'
import { block, copyGraph, empty, wire } from '../../src/canvas/graph'
import type { Recipe, RunSnapshot } from '../../shared/history'
import type { Asset, Canvas, Graph, Job } from '../../shared/model'
import { restoreGraph } from '../../src/studio/recipes'

type Captured = Job & { snapshot?: RunSnapshot }

function recipe({ snapshot, ...job }: Captured, ...outputs: string[]): Recipe {
  return { job, outputs, hasGraph: !!snapshot, created: 0, cost: null }
}

function asset(id: string): Asset {
  return {
    id,
    name: id,
    width: 1,
    height: 1,
    url: id,
    thumb: id,
    tags: [],
    favorite: false,
    folder: '',
    created: 0,
  }
}

function record(canvas: Canvas) {
  const jobs: Captured[] = []
  const hooks: Parameters<typeof run>[2] = {
    signal: new AbortController().signal,
    phase() {},
    patch(id, change) {
      Object.assign(canvas.nodes.find((n) => n.id === id)!.data, change)
    },
    async job(request) {
      jobs.push(request)
      if (request.kind === 'assistant') return { text: '새 AI 응답', assets: [] }
      return { assets: Array.from({ length: request.count ?? 1 }, (_, i) => asset(jobs.length + '-' + i)) }
    },
    async choose(_, ids) {
      return ids[1]
    },
  }
  return { jobs, hooks }
}

function outgoing(graph: Graph, id: string) {
  const output = block('output', 0, 0)
  const source = graph.nodes.find((node) => node.id === id)!
  return inputs(
    { nodes: [...graph.nodes, output], edges: [...graph.edges, wire(source, output.id)] },
    output.id,
  ).images
}

test('the frozen path includes groups, Select and AI results at dispatch, excluding unrelated nodes and later edits', async () => {
  const canvas = empty('프로젝트', '원본')
  const group = block('group', 5, 10)
  const source = block('generate', 20, 30, { text: '원본', title: '의상', mode: 'select', count: 2 })
  source.parentId = group.id
  const note = block('note', 20, 500, { text: '다른 작업' })
  note.parentId = group.id
  const prompt = block('prompt', 400, 0, { text: '@[' + source.id + '] 입히기' })
  const ai = block('assistant', 400, 300, { text: '수정', resultText: '지난 AI 응답' })
  const target = block('generate', 800, 0, {
    text: '장면',
    count: 2,
    selected: 'old',
    batch: ['old'],
    guidance: undefined,
  })
  const after = block('output', 1200, 0)
  canvas.nodes = [group, source, note, prompt, ai, target, after]
  canvas.edges = [
    wire(source, prompt.id),
    wire(prompt, target.id),
    wire(ai, target.id),
    wire(target, after.id),
  ]
  const { jobs, hooks } = record(canvas)
  const pending = run(canvas, { scope: 'all', ids: [] }, hooks)
  prompt.data.text = '실행 중 변경됨'
  canvas.name = '변경된 이름'
  await pending

  assert.equal(jobs[1].snapshot, undefined)
  const { snapshot } = jobs[2]
  assert.ok(snapshot)
  assert.equal(snapshot.project, '프로젝트')
  assert.equal(snapshot.canvasName, '원본')
  assert.equal(jobs[2].prompt, '@의상 (이미지 1) 입히기\n새 AI 응답\n장면')
  assert.deepEqual(jobs[2].images, ['1-1'])
  assert.deepEqual(
    snapshot.graph.nodes.map((n) => n.id),
    [group.id, source.id, prompt.id, ai.id, target.id],
  )
  assert.deepEqual(snapshot.graph.edges, canvas.edges.slice(0, 3))
  assert.equal(snapshot.graph.nodes[1].data.selected, '1-1')
  assert.equal(snapshot.graph.nodes[3].data.resultText, '새 AI 응답')
  assert.equal(snapshot.graph.nodes[4].data.selected, 'old')

  const restored = restoreGraph(recipe(jobs[2], '3-0', '3-1'), '3-1', snapshot)
  assert.deepEqual(outgoing(restored, target.id), ['3-1'])
  const copy = copyGraph(restored)
  const [parent, child, mention, , result] = copy.nodes
  assert.notEqual(child.id, source.id)
  assert.equal(child.parentId, parent.id)
  assert.equal(mention.data.text, '@[' + child.id + '] 입히기')
  assert.deepEqual(inputs(copy, result.id), { text: jobs[2].prompt, images: ['1-1'] })
  assert.equal(snapshot.graph.nodes[4].data.selected, 'old')
})

test('settings from an older result send the exact composed prompt and ordered references once', async () => {
  const job: Job = {
    id: 'legacy',
    node: 'old',
    canvas: 'deleted',
    kind: 'generate',
    model: 'gpt-image-2.6-flare',
    prompt: '미소 지어줘\n@의상 (이미지 1 · 옷)\n@배경 (이미지 2)',
    images: ['z', 'a'],
    ratio: '3:2',
    quality: 'high',
    count: 2,
  }
  const saved = recipe(job, 'first', 'second')
  const restored = restoreGraph(saved, 'second')
  const canvas = { ...empty('새 프로젝트', '새 캔버스'), ...restored }
  assert.deepEqual(
    canvas.nodes.slice(0, 2).map((n) => n.data.assetId),
    ['z', 'a'],
  )
  assert.deepEqual(outgoing(canvas, job.node), ['second'])
  assert.equal(estimate(canvas, { scope: 'node', ids: [job.node] }).requests, 0)
  assert.equal(
    estimate(restoreGraph(recipe(job, 'first'), 'first'), { scope: 'node', ids: [job.node] }).requests,
    1,
  )
  const { hooks, jobs } = record(canvas)
  await run(canvas, { scope: 'node', ids: [job.node], force: true }, hooks)
  assert.equal(jobs.length, 1)
  const { id, snapshot, ...actual } = jobs[0]
  assert.deepEqual({ ...actual, id: job.id, canvas: job.canvas }, job)
  assert.throws(() => restoreGraph(saved, 'other'))
  assert.throws(() => restoreGraph(saved, 'first', undefined, canvas))
})

test('a retried All request pins the correct source and output even when a fixed image duplicates the lane', async () => {
  const canvas = empty('테스트', 'All')
  const fixed = block('image', 0, 0, { assetId: 'B' })
  const source = block('generate', 0, 400, { mode: 'all', batch: ['A', 'B', 'C'], selected: 'A' })
  const target = block('generate', 450, 0, { text: '@[' + source.id + ']', mode: 'all', count: 2 })
  canvas.nodes = [fixed, source, target]
  canvas.edges = [wire(fixed, target.id), wire(source, target.id)]
  const { jobs, hooks } = record(canvas)
  const options: RunOptions = { scope: 'node', ids: [target.id] }
  const request = hooks.job
  hooks.job = async (job) => {
    if (jobs.length === 1) throw new Error('중단')
    return request(job)
  }
  await assert.rejects(run(canvas, options, hooks), /중단/)
  hooks.job = request
  canvas.name = '변경 후'
  assert.equal(estimate(canvas, options).requests, 2)
  await run(canvas, options, hooks)
  assert.deepEqual(
    jobs.map((j) => j.snapshot?.lane),
    ['A', 'B', 'C'].map((asset) => ({ node: source.id, asset })),
  )
  assert.deepEqual(jobs[1].images, ['B'])
  const { snapshot } = jobs[1]
  const saved = recipe(jobs[1], '2-0', '2-1')
  const graph = restoreGraph(saved, '2-1', snapshot)
  assert.deepEqual(inputs(graph, target.id), { text: jobs[1].prompt, images: ['B'] })
  assert.deepEqual(outgoing(graph, target.id), ['2-1'])
  assert.deepEqual(graph.nodes[2].data.history, ['2-0', '2-1'])
  assert.equal(graph.nodes[2].data.partial, undefined)
  assert.equal(estimate(graph, options).requests, 0)
  assert.equal(estimate(graph, { ...options, force: true }).requests, 1)
  assert.deepEqual(source.data.batch, ['A', 'B', 'C'])
  assert.equal(estimate(canvas, options).requests, 0)
})

test('pinning one All lane keeps a separate Compare choice and refuses to rerun after the pinned asset disappears', async () => {
  const canvas = empty('테스트', '비교')
  const source = block('generate', 0, 0, { mode: 'all', batch: ['A', 'B'] })
  const compare = block('compare', 400, 0, { batch: ['A', 'B'], selected: 'A' })
  const prompt = block('prompt', 400, 400, { text: '@[' + source.id + '] 입히기' })
  const target = block('generate', 800, 0)
  canvas.nodes = [source, compare, prompt, target]
  canvas.edges = [
    wire(source, compare.id),
    wire(source, prompt.id),
    wire(compare, target.id),
    wire(prompt, target.id),
  ]
  const first = record(canvas)
  const options: RunOptions = { scope: 'node', ids: [target.id], force: true }
  await run(canvas, options, first.hooks)
  const original = first.jobs[1]
  const graph = restoreGraph(recipe(original, '2-0'), '2-0', original.snapshot)
  const copy = { ...empty('테스트', '복원'), ...copyGraph(graph) }
  const replay = record(copy)
  options.ids = [copy.nodes[3].id]
  await run(copy, options, replay.hooks)
  assert.equal(replay.jobs.length, 1)
  assert.equal(replay.jobs[0].prompt, original.prompt)
  assert.deepEqual(replay.jobs[0].images, ['A', 'B'])
  assert.deepEqual(replay.jobs[0].snapshot?.lane, { node: copy.nodes[0].id, asset: 'B' })
  copy.nodes[0].data.batch = ['A', 'C']
  await assert.rejects(run(copy, options, replay.hooks), /고정/)
  assert.equal(replay.jobs.length, 1)
  delete copy.nodes[3].data.pinnedInput
  assert.equal(estimate(copy, options).requests, 2)
})

test('an upscale from a batch pins the chosen image both as input and as the next generation reference', async () => {
  const canvas = empty('프로젝트', '확대')
  const source = block('generate', 0, 0, { mode: 'all', batch: ['A', 'B'] })
  const up = block('upscale', 400, 0)
  const target = block('generate', 800, 0, { text: '구도 변경' })
  canvas.nodes = [source, up, target]
  canvas.edges = [wire(source, up.id), wire(up, target.id)]
  const { hooks, jobs } = record(canvas)
  await run(canvas, { scope: 'from', ids: [up.id] }, hooks)
  const enlarged = recipe(jobs[1], '2-0')
  for (const snapshot of [undefined, jobs[1].snapshot]) {
    const graph = restoreGraph(enlarged, '2-0', snapshot)
    assert.deepEqual(inputs(graph, up.id).images, ['B'])
    assert.deepEqual(outgoing(graph, up.id), ['2-0'])
  }
  const graph = restoreGraph(recipe(jobs[3], '4-0'), '4-0', jobs[3].snapshot)
  assert.deepEqual(inputs(graph, target.id).images, ['2-0'])
  assert.deepEqual(jobs[3].snapshot?.lane, { node: up.id, asset: '2-0' })
})

test('only an explicit, matching source canvas supplies current upstream inputs and keeps the target settings', async () => {
  const canvas = empty('프로젝트', '최신 입력')
  const source = block('image', 0, 0, { assetId: 'before' })
  const target = block('generate', 400, 0, { text: '옛 장면', quality: 'high' })
  canvas.nodes = [source, target]
  canvas.edges = [wire(source, target.id)]
  const { hooks, jobs } = record(canvas)
  await run(canvas, { scope: 'all', ids: [] }, hooks)
  const { snapshot } = jobs[0]
  const saved = recipe(jobs[0], '1-0')
  source.data.assetId = 'after'
  target.data.text = '새 장면'
  const old = restoreGraph(saved, '1-0', snapshot)
  const latest = restoreGraph(saved, '1-0', snapshot, canvas)
  assert.deepEqual(inputs(old, target.id).images, ['before'])
  assert.deepEqual(inputs(latest, target.id).images, ['after'])
  assert.equal(latest.nodes[1].data.text, '옛 장면')
  assert.equal(latest.nodes[1].data.stale, true)
  assert.equal(estimate(latest, { scope: 'node', ids: [target.id] }).requests, 1)
  latest.nodes[0].data.assetId = 'edited'
  assert.equal(source.data.assetId, 'after')
  assert.throws(() => restoreGraph(saved, '1-0', snapshot, { ...canvas, id: 'copy' }))
  assert.throws(() => restoreGraph(saved, '1-0', snapshot, { ...canvas, nodes: [] }))
})

test('latest inputs reject rewired, reordered or regrouped paths even when the original nodes remain', async () => {
  const canvas = empty('프로젝트', '입력 변경')
  const group = block('group', 0, 0)
  const a = block('image', 0, 0, { assetId: 'A' })
  const b = block('image', 0, 300, { assetId: 'B' })
  const prompt = block('prompt', 400, 0, { text: '장면' })
  prompt.parentId = group.id
  const target = block('generate', 800, 0)
  const output = block('output', 1200, 0)
  canvas.nodes = [group, a, b, prompt, target, output]
  canvas.edges = [wire(a, prompt.id), wire(prompt, target.id), wire(b, target.id)]
  const { hooks, jobs } = record(canvas)
  await run(canvas, { scope: 'node', ids: [target.id] }, hooks)
  const { snapshot } = jobs[0]
  const saved = recipe(jobs[0], '1-0')
  const latest = () => restoreGraph(saved, '1-0', snapshot, canvas)

  canvas.edges[0] = wire(b, prompt.id)
  assert.deepEqual(inputs(canvas, target.id).images, ['B'])
  assert.deepEqual(inputs(restoreGraph(saved, '1-0', snapshot), target.id).images, ['A', 'B'])
  assert.throws(latest, /연결/)

  canvas.edges = [wire(b, target.id), wire(a, prompt.id), wire(prompt, target.id)]
  assert.throws(latest, /연결/)
  canvas.edges = [wire(prompt, target.id), wire(target, output.id), wire(a, prompt.id), wire(b, target.id)]
  a.position.x += 10
  a.data.assetId = 'new'
  assert.deepEqual(inputs(latest(), target.id).images, ['new', 'B'])

  canvas.edges.push(wire(a, target.id))
  assert.throws(latest, /연결/)
  canvas.edges.pop()
  a.data.kind = 'generate'
  assert.throws(latest)
  a.data.kind = 'image'
  delete prompt.parentId
  assert.throws(latest, /연결/)
  prompt.parentId = group.id
  canvas.nodes = canvas.nodes.filter((node) => node !== group)
  assert.throws(latest)
})
