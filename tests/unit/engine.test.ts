import test from 'node:test'
import assert from 'node:assert/strict'
import { canLink, estimate, inputs, invalidate, requestPreview, run, withModels, type RunOptions } from '../../shared/graph/engine'
import type { RunJob } from '../../shared/history'
import { applyChange, inputsKey } from '../../shared/runtime'
import { restoreGraph } from '../../src/studio/recipes'
import { resolveGPT } from '../../shared/gpt'
import { copyGraph } from '../../src/canvas/graph'
import type { Asset, Block, Canvas, Data, Job, Kind, Phase, Reply } from '../../shared/model'

function block(id: string, kind: Kind, change: Partial<Data> = {}): Block {
  return { id, type: 'block', position: { x: 0, y: 0 }, data: { kind, title: id, ...change } }
}

const generate = (id: string, options: Partial<Data> = {}) => block(id, 'generate', { text: id, ...options })
const image = (id: string, assetId = id) => block(id, 'image', { assetId })

function canvas(nodes: Block[], ...links: [string, string][]): Canvas {
  const edges = links.map(([source, target]) => ({ id: source + '-' + target, source, target }))
  return { id: crypto.randomUUID(), name: '캔버스', project: '테스트', nodes, edges }
}

const all: RunOptions = { scope: 'all', ids: [] }

function asset(id: string): Asset {
  return { id, name: id, width: 1, height: 1, url: id, thumb: id, tags: [], favorite: false, folder: '', created: 0 }
}

function session(graph: Canvas) {
  const controller = new AbortController()
  const jobs: Job[] = []
  const states = new Map<string, Phase>()
  const hooks: Parameters<typeof run>[2] = {
    signal: controller.signal,
    phase(id, phase) { states.set(id, phase) },
    patch(id, data) {
      const node = graph.nodes.find(n => n.id === id)
      assert.ok(node)
      Object.assign(node.data, data)
    },
    async job(job) {
      jobs.push(job)
      const assets = Array.from({ length: job.count ?? 1 }, (_, index) => asset(job.node + jobs.length + '-' + index))
      return { assets, text: '응답 ' + job.node }
    },
    async choose() { throw new Error('예상하지 않은 선택 대기') }
  }
  return { controller, jobs, states, hooks, execute: (options = all) => run(graph, options, hooks) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { resolve, promise }
}

test('connects typed ports once and refuses cycles, including imported ones', async () => {
  const graph = canvas([image('i'), block('p', 'prompt'), generate('g'), block('a', 'analyze'), block('n', 'note')],
    ['p', 'g'], ['g', 'a'])
  assert.equal(canLink(graph, 'i', 'p'), true)
  assert.equal(canLink(graph, 'a', 'p'), false)
  assert.equal(canLink(graph, 'p', 'g'), false)
  assert.equal(canLink(graph, 'p', 'a'), false)
  assert.equal(canLink(graph, 'p', 'p'), false)
  assert.equal(canLink(graph, 'n', 'g'), false)
  graph.edges.push({ id: 'cycle', source: 'a', target: 'p' })
  const task = session(graph)
  await assert.rejects(task.execute(), /순환/)
  assert.equal(task.jobs.length, 0)
})

test('nested references retain both roles and position, send one image and keep incoming text order', async () => {
  const person = block('i', 'image', { title: '수진', role: '인물', assetId: 'same' })
  const pose = block('j', 'image', { title: '자세', role: '포즈', assetId: 'same' })
  const prompt = block('p', 'prompt', { text: '공통 @[i]' })
  const gen = generate('g', { text: '장면 @[j]' })
  const graph = canvas([gen, prompt, person, pose], ['i', 'p'], ['p', 'g'], ['j', 'g'])
  person.data.title = '희진'
  const preview = inputs(graph, 'g')
  assert.deepEqual(preview.images, ['same'])
  assert.match(preview.text, /^공통 @희진 .*이미지 1.*인물.*\n장면 @자세 .*이미지 1.*포즈/)
  const task = session(graph)
  await task.execute()
  assert.deepEqual(task.jobs[0].images, preview.images)
  assert.equal(task.jobs[0].prompt, preview.text)
  prompt.data.text = '멘션 제거'
  assert.deepEqual(inputs(graph, 'p').images, ['same'])
})

test('a disconnected mention or missing external result prevents the whole request batch', async () => {
  const graph = canvas([generate('first'), generate('later', { text: '@[lost]' })])
  const task = session(graph)
  await assert.rejects(task.execute(), /later.*멘션/)
  assert.equal(task.jobs.length, 0)
  assert.equal(task.states.get('later'), 'failed')
  graph.nodes[1].data.text = '다음 시안'
  graph.edges.push({ id: 'e', source: 'first', target: 'later' })
  await assert.rejects(task.execute({ scope: 'node', ids: ['later'] }), /first/)
  assert.equal(task.jobs.length, 0)
})

test('Combine sends six references once, reuses a match, keeps history and independent extracted images', async () => {
  const gen = generate('g', { count: 4 })
  const refs = Array.from('abcdef', id => image(id))
  const graph = canvas([gen, ...refs], ...refs.map((node): [string, string] => [node.id, gen.id]))
  const task = session(graph)
  const quote = estimate(graph, all)
  assert.equal(quote.requests, 1)
  assert.equal(quote.images, 4)
  assert.ok(quote.cost > 0)
  await task.execute()
  assert.deepEqual(task.jobs[0].images, Array.from('abcdef'))
  assert.deepEqual(gen.data.batch, ['g1-0', 'g1-1', 'g1-2', 'g1-3'])
  assert.equal(gen.data.selected, 'g1-0')
  const copy = image('extracted', gen.data.batch[1])
  graph.nodes.push(copy)
  assert.deepEqual(estimate(graph, all), { images: 0, requests: 0, cost: 0 })
  await task.execute()
  assert.equal(task.jobs.length, 1)
  await task.execute({ ...all, force: true })
  assert.equal(task.jobs.length, 2)
  assert.equal(gen.data.history?.length, 8)
  assert.equal(gen.data.history?.[4], 'g1-0')
  assert.equal(copy.data.assetId, 'g1-1')
  gen.data.quality = 'high'
  assert.equal(estimate(graph, all).requests, 1)
})

test('all five scopes respect dependencies and group membership without running paid parents implicitly', async () => {
  const cases: [RunOptions, string[]][] = [
    [{ scope: 'node', ids: ['b'] }, ['b']],
    [{ scope: 'selected', ids: ['group'] }, ['b', 'c']],
    [{ scope: 'until', ids: ['b'] }, ['a', 'b']],
    [{ scope: 'from', ids: ['b'] }, ['b', 'c']],
    [all, ['a', 'b', 'c', 'd']]
  ]
  for (const [options, expected] of cases) {
    const a = generate('a', { selected: 'prior', batch: ['prior'] })
    const group = block('group', 'group')
    const b = { ...generate('b'), parentId: 'group' }
    const c = { ...generate('c'), parentId: 'group' }
    const graph = canvas([group, c, b, a, generate('d'), block('n', 'note')], ['a', 'b'], ['b', 'c'])
    const task = session(graph)
    await task.execute(options)
    assert.deepEqual(task.jobs.map(j => j.node), expected)
    assert.equal(task.states.has('n'), false)
    assert.equal(task.states.has('group'), false)
  }
})

test('invalidate preserves results, marks all affected descendants, and leaves unrelated nodes intact', () => {
  const graph = canvas([image('i'), generate('a', { batch: ['old'] }), block('o', 'output'), image('j')],
    ['i', 'a'], ['a', 'o'])
  const next = invalidate(graph, ['i'])
  assert.deepEqual(next.nodes.map(n => n.data.stale), [true, true, true, undefined])
  assert.deepEqual(next.nodes[1].data.batch, ['old'])
  assert.equal(graph.nodes[0].data.stale, undefined)
})

test('Select 미리보기는 실행 입력과 템플릿에서 제외하고 새 결과가 오면 지운다', () => {
  const gen = generate('g', { mode: 'select', batch: ['a', 'b'] })
  const graph = canvas([gen, generate('next')], ['g', 'next'])
  const expected = inputsKey(graph, 'g')
  const downstream = inputsKey(graph, 'next')
  gen.previewAssetId = 'b'
  assert.equal(inputsKey(graph, 'next'), downstream)
  assert.deepEqual(inputs(graph, 'next').images, [])
  assert.equal(copyGraph(graph, undefined, true).nodes[0].previewAssetId, undefined)
  const updated = applyChange(graph, {
    canvas: graph.id, node: 'g', expected, invalidate: true,
    output: { batch: ['c', 'd'], history: ['c', 'd', 'a', 'b'] },
  })
  assert.deepEqual(updated.nodes[0].data.batch, ['c', 'd'])
  assert.equal(updated.nodes[0].previewAssetId, undefined)
  assert.deepEqual(inputs(updated, 'next').images, [])
})

test('Select waits for Continue and uses one selection in both branches', async () => {
  const gen = generate('g', { mode: 'select', count: 4 })
  const graph = canvas([gen, generate('b'), generate('c')], ['g', 'b'], ['g', 'c'])
  const task = session(graph)
  const candidates = deferred<string[]>()
  const choice = deferred<string>()
  task.hooks.choose = (_, ids) => { candidates.resolve(ids); return choice.promise }
  const running = task.execute()
  const ids = await candidates.promise
  assert.deepEqual(ids, ['g1-0', 'g1-1', 'g1-2', 'g1-3'])
  assert.equal(task.states.get('g'), 'choosing')
  assert.equal(task.jobs.length, 1)
  choice.resolve(ids[1])
  await running
  assert.equal(gen.data.selected, 'g1-1')
  assert.deepEqual(task.jobs.map(j => j.images), [[], ['g1-1'], ['g1-1']])
})

test('All combines each result with fixed references and forwards each upscale to Output', async () => {
  const gen = generate('g', { count: 4, mode: 'all' })
  const output = block('o', 'output')
  const graph = canvas([gen, image('fixed'), generate('v', { count: 2 }), block('u', 'upscale'), output],
    ['g', 'v'], ['fixed', 'v'], ['g', 'u'], ['u', 'o'])
  const quote = estimate(graph, all)
  assert.equal(quote.requests, 9)
  assert.equal(quote.images, 12)
  const task = session(graph)
  await task.execute()
  assert.equal(task.jobs.length, quote.requests)
  assert.equal(new Set(task.jobs.map(j => j.id)).size, 9)
  assert.deepEqual(task.jobs.filter(j => j.node === 'v').map(j => j.images),
    [['g1-0', 'fixed'], ['g1-1', 'fixed'], ['g1-2', 'fixed'], ['g1-3', 'fixed']])
  assert.deepEqual(output.data.batch, ['u6-0', 'u7-0', 'u8-0', 'u9-0'])
  assert.equal(output.data.selected, 'u6-0')
  assert.equal(estimate(graph, all).requests, 0)
})

test('request previews follow nested All lanes, deduplicate per request and honor a restored pin', async () => {
  const batch = generate('batch', { mode: 'all', batch: ['A', 'B'] })
  const prompt = block('p', 'prompt', { text: '@[batch]' })
  const target = generate('target', { text: '@[fixed]' })
  const graph = canvas([batch, prompt, image('fixed', 'B'), target],
    ['batch', 'p'], ['p', 'target'], ['fixed', 'target'])
  const task = session(graph)
  const options: RunOptions = { scope: 'node', ids: ['target'] }
  const first = requestPreview(graph, target.id)
  const second = requestPreview(graph, target.id, 1)
  assert.deepEqual(first, { index: 0, count: 2, images: ['A', 'B'], text: '@batch (이미지 1)\n@fixed (이미지 2)' })
  assert.deepEqual(second, { index: 1, count: 2, images: ['B'], text: '@batch (이미지 1)\n@fixed (이미지 1)' })
  await task.execute(options)
  assert.deepEqual(task.jobs.map(({ images, prompt }) => ({ images, text: prompt })),
    [first, second].map(({ images, text }) => ({ images, text })))
  target.data.pinnedInput = 'B'
  const pinned = requestPreview(graph, target.id, 1)
  assert.deepEqual(pinned, { ...second, count: 1, index: 0 })
  await task.execute(options)
  assert.equal(task.jobs.length, 3)
  assert.deepEqual(task.jobs[2].images, pinned.images)
  assert.equal(task.jobs[2].prompt, pinned.text)
  delete batch.data.batch
  assert.deepEqual(requestPreview(graph, target.id), { ...inputs(graph, target.id), count: 1, index: 0 })
  await assert.rejects(task.execute(options), /batch/)
})

test('two All sources need a choice before generation and can be combined in Compare', async () => {
  const a = generate('a', { count: 2, mode: 'all' })
  const b = generate('b', { count: 3, mode: 'all' })
  const graph = canvas([a, b, generate('c')], ['a', 'c'], ['b', 'c'])
  const task = session(graph)
  await assert.rejects(task.execute(), /All/)
  assert.equal(task.jobs.length, 0)
  const compare = block('c', 'compare')
  graph.nodes[2] = compare
  graph.nodes.push(block('u', 'upscale'))
  graph.edges.push({ id: 'cu', source: 'c', target: 'u' })
  let choices = 0
  task.hooks.choose = async (_, ids) => {
    choices++
    assert.deepEqual(ids, ['a1-0', 'a1-1', 'b2-0', 'b2-1', 'b2-2'])
    return ids[3]
  }
  await task.execute()
  assert.deepEqual(task.jobs[2].images, ['b2-1'])
  await task.execute()
  assert.equal(choices, 1)
  assert.equal(task.jobs.length, 3)
})

test('analysis, ordered local merge and assistant feed the generator', async () => {
  const merge = block('m', 'merge')
  const graph = canvas([image('i'), block('a', 'analyze'), block('p', 'prompt', { text: '추가' }), merge,
    block('t', 'assistant'), generate('g')], ['i', 'a'], ['p', 'm'], ['a', 'm'], ['m', 't'], ['t', 'g'])
  const task = session(graph)
  await task.execute()
  assert.deepEqual(task.jobs.map(j => j.kind), ['analyze', 'assistant', 'generate'])
  assert.equal(merge.data.resultText, '추가\n응답 a')
  assert.equal(task.jobs[1].prompt, merge.data.resultText)
  assert.equal(task.jobs[2].prompt, '응답 t\ng')
  assert.deepEqual(task.jobs[2].images, [])
})

test('Stop interrupts a pending job, blocks duplicates and ignores late responses after a new run', async () => {
  const gen = generate('g')
  const graph = canvas([gen, generate('h')], ['g', 'h'])
  const first = session(graph)
  const late = deferred<Reply>()
  first.hooks.job = job => { first.jobs.push(job); return late.promise }
  const running = first.execute()
  assert.equal(first.jobs.length, 1)
  const next = session(graph)
  await assert.rejects(next.execute(), /이미 실행/)
  first.controller.abort()
  await assert.rejects(running, { name: 'AbortError' })
  assert.equal(first.states.get('h'), 'stopped')
  await next.execute()
  late.resolve({ assets: [asset('late')] })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(first.jobs.length, 1)
  assert.deepEqual(gen.data.batch, ['g1-0'])
  assert.equal(first.states.get('g'), 'stopped')
})

test('Stop during Select preserves the gallery and resumes without repaying or using a late choice', async () => {
  const gen = generate('g', { mode: 'select', count: 2 })
  const graph = canvas([gen, generate('h')], ['g', 'h'])
  const task = session(graph)
  const waiting = deferred<string[]>()
  const choice = deferred<string>()
  task.hooks.choose = (_, ids) => { waiting.resolve(ids); return choice.promise }
  const running = task.execute()
  await waiting.promise
  task.controller.abort()
  await assert.rejects(running, { name: 'AbortError' })
  assert.deepEqual(gen.data.batch, ['g1-0', 'g1-1'])
  assert.equal(task.jobs.length, 1)
  const next = session(graph)
  next.hooks.choose = async (_, ids) => ids[1]
  await next.execute()
  choice.resolve('g1-0')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(gen.data.selected, 'g1-1')
  assert.deepEqual(next.jobs.map(j => j.images), [['g1-1']])
})

test('server failures identify the node, stop pending work and release the canvas lock', async () => {
  const task = session(canvas([generate('g'), generate('h')], ['g', 'h']))
  task.hooks.job = async job => { task.jobs.push(job); throw new Error('크레딧 부족') }
  await assert.rejects(task.execute(), /g.*크레딧 부족/)
  assert.equal(task.states.get('g'), 'failed')
  assert.equal(task.states.get('h'), 'stopped')
  assert.equal(task.jobs.length, 1)
  await assert.rejects(task.execute(), /크레딧 부족/)
  assert.equal(task.jobs.length, 2)
})

test('reuse follows request inputs across copied nodes and never relies on a stale sample', async () => {
  const gen = generate('g', { sample: true, batch: ['sample'], selected: 'sample' })
  const graph = canvas([gen])
  const task = session(graph)
  await task.execute()
  assert.equal(task.jobs.length, 0)
  gen.data.stale = true
  await task.execute()
  assert.equal(task.jobs.length, 1)
  assert.equal(gen.data.sample, false)
  const copy = canvas([{ ...gen, id: 'new-id' }])
  assert.equal(estimate(copy, all).requests, 0)
})

test('changing an upstream result invalidates downstream samples in quotes too', async () => {
  const sample = generate('b', { sample: true, batch: ['sample'], selected: 'sample' })
  const graph = canvas([generate('a'), sample], ['a', 'b'])
  const task = session(graph)
  assert.equal(estimate(graph, all).requests, 2)
  await task.execute()
  assert.equal(task.jobs.length, 2)
  assert.equal(sample.data.sample, false)
})

test('multistage All carries the full multiplicity including through nested prompts', async () => {
  const graph = canvas([generate('a', { mode: 'all', count: 3 }), block('p', 'prompt', { text: '@[a] 기반' }),
    generate('b', { mode: 'all', count: 2 }), block('u', 'upscale')], ['a', 'p'], ['p', 'b'], ['b', 'u'])
  const task = session(graph)
  const quote = estimate(graph, all)
  assert.equal(quote.requests, 10)
  assert.equal(quote.images, 9)
  await task.execute()
  assert.equal(task.jobs.length, quote.requests)
  assert.deepEqual(task.jobs.slice(1, 4).map(j => j.images), [['a1-0'], ['a1-1'], ['a1-2']])
  assert.equal(estimate(graph, all).requests, 0)
})

test('invalid output counts and unrepresentable All totals stop during preflight', () => {
  for (const count of [0, -1, 1.2, 11]) {
    assert.throws(() => estimate(canvas([generate('x', { count })]), all), /생성 수/)
  }
  const nodes = Array.from({ length: 17 }, (_, i) => generate(String(i), { count: 10, mode: 'all' }))
  const graph = canvas(nodes, ...nodes.slice(1).map((n, i): [string, string] => [nodes[i].id, n.id]))
  assert.throws(() => estimate(graph, all), /예상 작업 수/)
})

test('a failed middle request keeps successful images in history but never forwards an incomplete batch', async () => {
  const gen = generate('b', { batch: ['prior'], selected: 'prior' })
  const graph = canvas([generate('a', { count: 3, mode: 'all' }), gen, block('out', 'output')],
    ['a', 'b'], ['b', 'out'])
  const task = session(graph)
  const job = task.hooks.job
  task.hooks.job = async request => {
    if (task.jobs.length === 2) throw new Error('네트워크 오류')
    return job(request)
  }
  await assert.rejects(task.execute(), /네트워크 오류/)
  assert.deepEqual(gen.data.history, ['b2-0', 'prior'])
  assert.deepEqual(gen.data.batch, ['prior'])
  assert.equal(gen.data.selected, 'prior')
  assert.equal(task.states.get('out'), 'stopped')
})

test('running a node takes a snapshot of later instructions and keeps unrelated scope outside the run', async () => {
  const later = generate('b')
  const graph = canvas([generate('a'), later, generate('c')], ['a', 'b'], ['b', 'c'])
  const task = session(graph)
  const run = task.execute({ scope: 'until', ids: ['b'] })
  later.data.text = '사용자가 입력한 새 내용'
  await run
  assert.equal(task.jobs[1].prompt, 'b')
  assert.equal(later.data.text, '사용자가 입력한 새 내용')
  assert.equal(graph.nodes[2].data.stale, true)
  assert.equal(task.states.has('c'), false)
})

test('a disconnected Compare choice never reaches a downstream-only run, even through another Compare', async () => {
  const inner = block('inner', 'compare', { batch: ['A', 'B'], selected: 'B' })
  const outer = block('outer', 'compare', { batch: ['B'], selected: 'B' })
  const graph = canvas([image('A'), image('B'), inner, outer, generate('g')],
    ['A', 'inner'], ['B', 'inner'], ['inner', 'outer'], ['outer', 'g'])
  const task = session(graph)
  const onlyChild: RunOptions = { scope: 'node', ids: ['g'] }
  assert.deepEqual(inputs(graph, 'g').images, ['B'])
  graph.edges = graph.edges.filter(edge => edge.source !== 'B')
  await assert.rejects(task.execute(onlyChild), /선택/)
  assert.equal(task.jobs.length, 0)
  assert.throws(() => estimate(graph, onlyChild), /선택/)
  assert.throws(() => estimate(graph, { scope: 'node', ids: ['outer'] }), /선택/)
  assert.deepEqual(inputs(graph, 'inner').images, ['A'])
  assert.deepEqual(inputs(graph, 'outer').images, [])
  assert.deepEqual(inputs(graph, 'g').images, [])
  task.hooks.choose = async (_, ids) => {
    assert.deepEqual(ids, ['A'])
    return ids[0]
  }
  await task.execute()
  assert.deepEqual(task.jobs.map(job => job.images), [['A']])
  assert.deepEqual(inputs(graph, 'g').images, ['A'])
})

test('All retries resume after repeated failures and reload, quoting only remaining work plus full downstream width', async () => {
  const source = generate('a', { mode: 'all', batch: ['X', 'Y', 'Z'] })
  const gen = generate('b', { mode: 'all', count: 2, history: ['old'] })
  const graph = canvas([source, gen, block('up', 'upscale')], ['a', 'b'], ['b', 'up'])
  const from: RunOptions = { scope: 'from', ids: ['b'] }
  const only: RunOptions = { scope: 'node', ids: ['b'] }
  const first = session(graph)
  first.hooks.job = async job => {
    first.jobs.push(job)
    if (first.jobs.length % 2 === 0) throw new Error('실패')
    return { assets: [asset(job.images[0] + '1'), asset(job.images[0] + '2')] }
  }
  await assert.rejects(first.execute(from), /실패/)
  await assert.rejects(first.execute(from), /실패/)
  assert.deepEqual(first.jobs.map(job => job.images), [['X'], ['Y'], ['Y'], ['Z']])
  const saved: Canvas = JSON.parse(JSON.stringify(graph))
  const data = saved.nodes[1].data
  assert.deepEqual(data.history, ['X1', 'X2', 'Y1', 'Y2', 'old'])
  assert.deepEqual(inputs(saved, 'up').images, [])
  assert.equal(estimate(saved, only).requests, 1)
  assert.equal(estimate(saved, only).images, 2)
  assert.equal(estimate(saved, from).requests, 7)
  assert.equal(estimate(saved, from).cost, estimate(saved, only).cost)
  const full = estimate(saved, { ...only, force: true })
  assert.equal(full.requests, 3)
  assert.equal(full.cost, 3 * estimate(saved, only).cost)
  const retry = session(saved)
  await retry.execute(from)
  const expected = ['X1', 'X2', 'Y1', 'Y2', 'b1-0', 'b1-1']
  assert.deepEqual(retry.jobs.map(job => job.images), ['Z', ...expected].map(id => [id]))
  assert.deepEqual(data.batch, expected)
  assert.deepEqual(data.history, [...expected, 'old'])
  assert.equal(estimate(saved, from).requests, 0)
})

test('a newer partial forced run takes precedence over the last complete result and waits for Select', async () => {
  const source = generate('a', { mode: 'all', batch: ['X', 'Y'] })
  const gen = generate('b', { mode: 'select' })
  const graph = canvas([source, gen, generate('c')], ['a', 'b'], ['b', 'c'])
  const from: RunOptions = { scope: 'from', ids: ['b'] }
  const task = session(graph)
  task.hooks.choose = async (_, ids) => ids[0]
  await task.execute(from)
  assert.equal(estimate(graph, from).requests, 0)
  const job = task.hooks.job
  task.hooks.job = async request => {
    if (request.images[0] === 'Y') throw new Error('실패')
    return job(request)
  }
  await assert.rejects(task.execute({ ...from, force: true }), /실패/)
  assert.deepEqual(gen.data.batch, ['b1-0', 'b2-0'])
  assert.equal(estimate(graph, from).requests, 2)
  assert.equal(estimate(graph, { ...from, force: true }).requests, 3)
  task.hooks.job = job
  task.hooks.choose = async (_, ids) => {
    assert.deepEqual(ids, ['b4-0', 'b5-0'])
    return ids[1]
  }
  await task.execute(from)
  assert.deepEqual(task.jobs.slice(3).map(j => j.images), [['X'], ['Y'], ['b5-0']])
  assert.deepEqual(gen.data.history, ['b4-0', 'b5-0', 'b1-0', 'b2-0'])
  assert.equal(estimate(graph, from).requests, 0)
})

test('Stop preserves completed analysis only and a late reply cannot replace the retried text', async () => {
  const source = generate('a', { mode: 'all', batch: ['X', 'Y'] })
  const analysis = block('b', 'analyze')
  const graph = canvas([source, analysis, generate('c')], ['a', 'b'], ['b', 'c'])
  const from: RunOptions = { scope: 'from', ids: ['b'] }
  const first = session(graph)
  const late = deferred<Reply>()
  first.hooks.job = async job => {
    if (job.images[0] === 'X') return { assets: [], text: '첫 결과' }
    first.controller.abort()
    return late.promise
  }
  await assert.rejects(first.execute(from), { name: 'AbortError' })
  assert.equal(analysis.data.resultText, undefined)
  assert.equal(first.states.get('c'), 'stopped')
  assert.equal(estimate(graph, from).requests, 2)
  const retry = session(graph)
  await retry.execute(from)
  late.resolve({ assets: [], text: '늦은 응답' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(retry.jobs.map(job => job.images), [['Y'], []])
  assert.equal(retry.jobs[1].prompt, '첫 결과\n응답 b\nc')
  assert.equal(analysis.data.resultText, '첫 결과\n응답 b')
})

test('All partial results belong to the exact ordered requests and stay out of templates', async () => {
  const source = generate('a', { mode: 'all', batch: ['X', 'Y', 'Z'] })
  const gen = generate('b', { mode: 'auto' })
  const graph = canvas([source, gen, generate('c')], ['a', 'b'], ['b', 'c'])
  const from: RunOptions = { scope: 'from', ids: ['b'] }
  const task = session(graph)
  const job = task.hooks.job
  task.hooks.job = async request => {
    if (request.images[0] === 'Y') throw new Error('실패')
    return job(request)
  }
  await assert.rejects(task.execute(from), /실패/)
  assert.equal(estimate(graph, from).requests, 3)
  assert.deepEqual(copyGraph(graph, undefined, true).nodes[1].data, generate('b', { mode: 'auto' }).data)
  source.data.batch = ['X', 'Z', 'Y']
  assert.equal(estimate(graph, from).requests, 4)
  source.data.batch = ['X', 'Y', 'Z']
  gen.data.quality = 'high'
  assert.equal(estimate(graph, from).requests, 4)
  task.hooks.job = job
  await task.execute(from)
  assert.deepEqual(task.jobs.slice(1).map(j => j.images), [['X'], ['Y'], ['Z'], ['b2-0']])
  assert.deepEqual(gen.data.history, ['b2-0', 'b3-0', 'b4-0', 'b1-0'])
})

const models = [
  { id: 'gpt-z', label: 'Z', defaultEffort: 'high', efforts: ['low', 'high'], vision: true, isDefault: false },
  { id: 'gpt-a', label: 'A', defaultEffort: 'medium', efforts: ['medium', 'high'], vision: true, isDefault: true },
]

test('GPT defaults and overrides follow the supported effort list and preserve missing models', () => {
  assert.deepEqual(resolveGPT(models), { model: 'gpt-a', effort: 'medium' })
  const defaults = { model: 'gpt-z', effort: 'low' }
  assert.deepEqual(resolveGPT(models, defaults, {}), defaults)
  assert.deepEqual(resolveGPT(models, defaults, { effort: 'high' }), { model: 'gpt-z', effort: 'high' })
  assert.deepEqual(resolveGPT(models, defaults, { model: 'gpt-a', effort: 'low' }), {
    model: 'gpt-a', effort: 'medium',
  })
  const c = canvas([generate('g', { gpt: { model: 'removed' } })])
  assert.throws(() => estimate(withModels(c, models), all), /GPT/)
  assert.equal(c.nodes[0].data.gpt?.model, 'removed')
})

test('GPT and effort affect request reuse independently and restore the exact effective settings', async () => {
  const c = canvas([block('a', 'assistant', { text: 'write' }), generate('g')], ['a', 'g'])
  const defaults = { image: { model: 'gpt-z', effort: 'low' }, text: { effort: 'high' } }
  const task = session(c)
  await run(withModels(c, models, defaults), all, task.hooks)
  assert.deepEqual(task.jobs.map(j => [j.kind, j.model, j.effort]), [
    ['assistant', 'gpt-a', 'high'], ['generate', 'gpt-z', 'low'],
  ])
  assert.ok(c.nodes.every(n => !n.data.model && !n.data.gpt && !n.data.effort))
  assert.equal(estimate(withModels(c, models, defaults), all).requests, 0)
  defaults.image.effort = 'high'
  assert.equal(estimate(withModels(c, models, defaults), all).requests, 1)
  await run(withModels(c, models, defaults), all, task.hooks)
  defaults.image.model = 'gpt-a'
  assert.equal(estimate(withModels(c, models, defaults), all).requests, 1)
  c.nodes[1].data.gpt = { model: 'gpt-z', effort: 'high' }
  assert.equal(estimate(withModels(c, models, defaults), all).requests, 0)
  const original = task.jobs[1] as RunJob
  const restored = restoreGraph(
    { job: original, outputs: ['out'], created: 1, cost: null, hasGraph: true }, 'out', original.snapshot,
  )
  assert.deepEqual(restored.nodes.map(n => n.data.gpt), [
    { model: 'gpt-a', effort: 'high' }, { model: 'gpt-z', effort: 'low' },
  ])
  assert.equal(estimate(withModels({ ...c, ...restored }, models, defaults), all).requests, 0)
  const analyze = block('vision', 'analyze')
  const local = block('local', 'upscale')
  const [vision, upscaled] = withModels(canvas([analyze, local]), models, defaults).nodes
  assert.equal(vision.data.effort, 'high')
  assert.equal(upscaled, local)
})
