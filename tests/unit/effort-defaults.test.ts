import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { resolveGPT } from '../../shared/gpt'
import { withModels } from '../../shared/graph/engine'
import type { GPTModel } from '../../shared/model'
import { GPTPicker } from '../../src/app/GPTPicker'
import { block, empty } from '../../src/canvas/graph'

const models: GPTModel[] = [
  {
    id: 'gpt-a',
    label: 'A',
    vision: true,
    isDefault: true,
    defaultEffort: 'medium',
    efforts: ['low', 'medium', 'xhigh', 'max'],
  },
  {
    id: 'gpt-b',
    label: 'B',
    vision: true,
    isDefault: false,
    defaultEffort: 'high',
    efforts: ['medium', 'high'],
  },
]

test('image generation, text and analysis default to extra high when supported', () => {
  const canvas = empty('project', 'canvas')
  canvas.nodes = [block('generate', 0, 0), block('assistant', 0, 0), block('analyze', 0, 0)]
  const { nodes } = withModels(canvas, models)
  assert.deepEqual(
    nodes.map((n) => n.data.effort),
    ['xhigh', 'xhigh', 'xhigh'],
  )
})

test('explicit efforts take precedence and model changes respect available efforts', () => {
  const defaults = { model: 'gpt-a', effort: 'low' }
  assert.deepEqual(resolveGPT(models, defaults), defaults)
  assert.equal(resolveGPT(models, defaults, { effort: 'max' }).effort, 'max')
  assert.equal(resolveGPT(models, defaults, { model: 'gpt-a' }).effort, 'xhigh')
  assert.equal(resolveGPT(models, defaults, { model: 'gpt-b', effort: 'xhigh' }).effort, 'high')
  assert.equal(resolveGPT(models, defaults, { model: 'missing' }).effort, '')
})

test('the picker shows the effective automatic effort even with a manual override', () => {
  const html = renderToStaticMarkup(
    createElement(GPTPicker, {
      models,
      label: '이미지',
      choice: { model: 'gpt-a', effort: 'low' },
      onChange() {},
    }),
  )
  assert.match(html, /· 매우 높음/)
})
