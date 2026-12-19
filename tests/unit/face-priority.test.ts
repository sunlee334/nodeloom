import assert from 'node:assert/strict'
import test from 'node:test'
import { estimate, requestPreview, run } from '../../shared/graph/engine'
import type { RunJob } from '../../shared/history'
import { block, empty, wire } from '../../src/canvas/graph'
import { restoreGraph } from '../../src/studio/recipes'

test('face priority uses the actual deduplicated attachments of each request, including nested inputs', async () => {
  const canvas = empty('Portraits', 'Variations')
  const batch = block('generate', 0, 0, { mode: 'all', batch: ['pose', 'side'] })
  const pose = block('image', 0, 0, { assetId: 'pose', role: '포즈' })
  const front = block('image', 0, 0, { assetId: 'front', role: '인물' })
  const alias = block('image', 0, 0, { assetId: 'front', role: 'Face' })
  const profile = block('image', 0, 0, { assetId: 'profile', role: 'Person' })
  const prompt = block('prompt', 0, 0, { text: `@[${front.id}] 웃는 모습` })
  const target = block('generate', 0, 0)
  canvas.nodes = [batch, pose, front, alias, profile, prompt, target]
  canvas.edges = [
    wire(batch, target.id),
    wire(pose, target.id),
    wire(front, prompt.id),
    wire(prompt, target.id),
    wire(alias, target.id),
    wire(profile, target.id),
  ]

  const requests: RunJob[] = []
  await run(
    canvas,
    { scope: 'node', ids: [target.id] },
    {
      signal: new AbortController().signal,
      phase() {},
      patch() {},
      async choose() {
        throw Error('No choice expected')
      },
      async job(job) {
        requests.push(job)
        const id = String(requests.length)
        return {
          assets: [
            {
              id,
              name: id,
              width: 1,
              height: 1,
              url: id,
              thumb: id,
              favorite: false,
              tags: [],
              folder: '',
              created: 0,
            },
          ],
        }
      },
    },
  )

  assert.deepEqual(
    requests.map((job) => job.images),
    [
      ['pose', 'front', 'profile'],
      ['side', 'pose', 'front', 'profile'],
    ],
  )
  assert.match(requests[0].prompt, /얼굴 기준은 이미지 2, 3이다/)
  assert.match(requests[1].prompt, /얼굴 기준은 이미지 3, 4이다/)
  for (const [index, job] of requests.entries()) {
    const preview = requestPreview(canvas, target.id, index)
    assert.equal(preview.text, job.prompt)
    assert.deepEqual(preview.images, job.images)
    assert.equal(job.prompt.match(/얼굴 기준/g)?.length, 1)
    assert.equal(job.prompt.match(/피부 결/g)?.length, 1)
    assert.match(job.prompt, /포즈.*섞지/)
    const restored = restoreGraph(
      { job, outputs: ['out'], hasGraph: true, created: 0, cost: null },
      'out',
      job.snapshot,
    )
    assert.equal(requestPreview(restored, target.id).text, job.prompt)
  }
})

test('automatic guidance requires a real prompt and only names a connected face reference', () => {
  const ref = block('image', 0, 0, { assetId: 'sky', role: '배경' })
  const gen = block('generate', 0, 0, { text: '  ' })
  const graph = { nodes: [ref, gen], edges: [wire(ref, gen.id)] }
  assert.throws(() => estimate(graph, { scope: 'all', ids: [] }), /프롬프트/)
  assert.doesNotMatch(requestPreview(graph, gen.id).text, /피부 결/)
  gen.data.text = '수채화'
  const preview = () => requestPreview(graph, gen.id).text
  assert.doesNotMatch(preview(), /얼굴 기준/)
  assert.match(preview(), /비사진 표현/)
  ref.data.role = '얼굴'
  gen.data.guidance = { facePriority: true, naturalPhoto: false }
  assert.match(preview(), /얼굴 기준은 이미지 1이다/)
  assert.doesNotMatch(preview(), /피부 결/)
  gen.data.guidance = { facePriority: false, naturalPhoto: true }
  assert.doesNotMatch(preview(), /얼굴 기준/)
  assert.match(preview(), /피부 결/)
  delete gen.data.guidance
  assert.equal(preview(), '수채화\n@Image (이미지 1 · 얼굴)')
  assert.equal(gen.data.text, '수채화')
})

test('literal restoration never duplicates saved guidance', () => {
  const gen = block('generate', 0, 0, { text: 'portrait' })
  const prompt = requestPreview({ nodes: [gen], edges: [] }, gen.id).text
  const job = { id: 'job', kind: 'generate' as const, canvas: 'previous', node: gen.id, images: [], prompt }
  const restored = restoreGraph({ job, outputs: ['out'], hasGraph: false, created: 0, cost: null }, 'out')
  assert.equal(requestPreview(restored, gen.id).text, prompt)
})

test('reusing a multiline prompt adds only missing guidance and preserves the original lines', () => {
  const face = block('image', 0, 0, { assetId: 'portrait', role: '인물', omitLabel: true })
  const shared = block('prompt', 0, 0, { text: '창가' })
  const gen = block('generate', 0, 0)
  const graph = { nodes: [face, shared, gen], edges: [wire(face, shared.id), wire(shared, gen.id)] }
  const preview = () => requestPreview(graph, gen.id).text
  const [identity, , photo] = preview().split('\n')
  assert.match(identity, /얼굴 기준은 이미지 1이다/)
  assert.match(photo, /피부 결/)

  shared.data.text = '창가\n' + photo
  assert.equal(preview(), identity + '\n' + shared.data.text)
  shared.data.text = ['창가', photo, identity, photo, '미소'].join('\r\n')
  assert.equal(preview(), shared.data.text)
  shared.data.text = identity.replace('이미지 1', '이미지 2') + '\n참고 문구 ' + photo
  assert.equal(preview(), [identity, shared.data.text, photo].join('\n'))
})
