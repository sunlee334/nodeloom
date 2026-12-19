import assert from 'node:assert/strict'
import test from 'node:test'
import { estimate, inputs } from '../../shared/graph/engine'
import { copyGraph } from '../../src/canvas/graph'
import type { Recipe } from '../../shared/history'
import { restoreGraph } from '../../src/studio/recipes'

function settings(prompt: string) {
  const recipe: Recipe = {
    job: { id: 'job', canvas: 'old', node: 'Spring', kind: 'generate', prompt, images: ['model'] },
    outputs: ['result'],
    created: 0,
    cost: null,
    hasGraph: false,
  }
  return restoreGraph(recipe, 'result')
}

test('restoring and copying a compiled prompt keeps bracketed text even when it matches a node ID', () => {
  const text = 'Title @[Spring]\n@[Look 1] (이미지 1)'
  const graph = copyGraph(settings(text))
  const target = graph.nodes[1]
  assert.equal(target.data.text, text)
  assert.deepEqual(inputs(graph, target.id), { text, images: ['model'] })
  assert.equal(estimate(graph, { scope: 'node', ids: [target.id] }).requests, 0)
})

test('new mentions next to restored text still follow copied references and require a connection', () => {
  const graph = settings('Title @[Spring]')
  const [source, target] = graph.nodes
  target.data.text += ' with @[' + source.id + ']'
  const copy = copyGraph(graph)
  const [image, result] = copy.nodes
  image.data.title = '사진'
  assert.equal(inputs(copy, result.id).text, 'Title @[Spring] with @사진 (이미지 1)')
  const options = { scope: 'node' as const, ids: [result.id] }
  assert.equal(estimate(copy, options).requests, 1)
  copy.edges = []
  assert.throws(() => estimate(copy, options), /멘션/)
})
