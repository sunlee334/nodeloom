import assert from 'node:assert/strict'
import test from 'node:test'
import { block, empty, group, wire } from '../../src/canvas/graph'
import { forkVersion, freeSpace } from '../../src/studio/restore'

test('전체 버전은 뷰포트·선택·그룹·멘션을 유지하면서 독립된 Canvas가 된다', () => {
  const input = block('image', -40, 25, { assetId: 'photo' })
  const prompt = block('prompt', 400, 50, { text: '@[' + input.id + '] 웃는 얼굴' })
  input.selected = prompt.selected = true
  const graph = group({ nodes: [input, prompt], edges: [wire(input, prompt.id)] })
  assert.ok(graph)
  graph.nodes[0].selected = false
  graph.nodes[2].selected = true
  const viewport = { x: -27, y: 309, zoom: 1.2 }
  const canvas = { ...empty('프로젝트', '원본'), ...graph, viewport }
  const original = structuredClone(canvas)
  const next = forkVersion(canvas, 'v1', '첫 번째 분기')
  assert.deepEqual(canvas, original)
  assert.notEqual(canvas.id, next.id)
  assert.equal(next.versionId, 'v1')
  assert.equal(next.name, '첫 번째 분기')
  assert.equal(next.project, canvas.project)
  assert.deepEqual(next.viewport, viewport)
  const [parent, image, text] = next.nodes
  assert.notEqual(parent.id, graph.nodes[0].id)
  assert.equal(image.parentId, parent.id)
  assert.equal(text.parentId, parent.id)
  assert.equal(text.selected, true)
  assert.equal(parent.selected, false)
  assert.notEqual(input.id, image.id)
  assert.equal(image.data.assetId, 'photo')
  assert.equal(text.data.text, '@[' + image.id + '] 웃는 얼굴')
  assert.equal(next.edges[0].source, image.id)
  assert.equal(next.edges[0].target, text.id)
  assert.notEqual(next.edges[0].id, graph.edges[0].id)
})

test('기존 그룹 바깥으로 나온 자식과 음수 좌표를 포함해 빈 영역에 놓는다', () => {
  const parent = { ...block('group', 120, 30), style: { width: 840 } }
  const old = { ...block('image', 830, 45), parentId: parent.id, measured: { width: 240 } }
  const fresh = { ...block('image', -80, -60), parentId: 'newGroup' }
  const path = { nodes: [{ ...block('group', -320, 0), id: 'newGroup' }, fresh], edges: [] }
  const offset = freeSpace({ nodes: [parent, old], edges: [] }, path)
  assert.ok(offset.x - 400 > 120 + 830 + 240)
  assert.equal(offset.y - 60, 30)
  assert.deepEqual(freeSpace({ nodes: [], edges: [] }, path), { x: 0, y: 0 })
})
