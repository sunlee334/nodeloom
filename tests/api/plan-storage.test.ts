import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createApp } from '../../server/app.ts'
import { planner } from '../../server/runtime/plans.ts'
import { documents } from '../../server/storage/documents.ts'
import { runStore } from '../../server/storage/runs.ts'
import { block, empty } from '../../src/canvas/graph.ts'

test('a stored execution shares the input graph and restores the approved settings and history', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'plan-store-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  createApp(root)
  const path = join(root, 'nodeloom.sqlite')
  const db = new DatabaseSync(path)
  const docs = documents(db)
  const plans = planner(docs)
  const store = runStore(db, docs)
  const source = empty('', 'Original')
  const target = block('generate', 0, 0, { text: 'sea', history: ['old'] })
  const unused = block('assistant', 0, 0, { model: 'default', effort: 'low' })
  const note = 'x'.repeat(1024 ** 2)
  source.nodes = [target, unused, block('note', 0, 0, { text: note })]
  const options = { scope: 'node', ids: [target.id], force: true }
  const effective = [
    { id: target.id, model: 'chosen', effort: 'high' },
    { id: unused.id, model: 'unavailable', effort: '' },
  ]
  const approval = plans.prepare({ source, effective, options })
  const current = structuredClone(source)
  current.nodes[0].data.history = ['new', 'old']
  docs.save({ active: current.id, canvases: [current], templates: [] }, true, undefined)
  const plan = plans.approved(approval.id)
  store.create('current', plan)
  const original = JSON.stringify(plan)
  const legacy = structuredClone(source)
  delete legacy.nodes[1].data.model
  delete legacy.nodes[1].data.effort
  const oldPlan = plans.approved(plans.prepare({ source, canvas: legacy, options }).id)
  store.create('legacy', oldPlan)
  db.prepare('UPDATE executions SET document=? WHERE id=?').run(JSON.stringify(oldPlan), 'legacy')
  store.create('cleared', plans.approved(plans.prepare({ source, canvas: legacy, options }).id))
  db.close()

  const reopened = new DatabaseSync(path)
  t.after(() => reopened.close())
  const restored = runStore(reopened, documents(reopened))
  const execution = restored.restore('current')
  assert.deepEqual(execution.plan, JSON.parse(original))
  execution.plan.canvas.nodes[2].data.text = 'changed'
  assert.equal(execution.plan.source.nodes[2].data.text, note)
  assert.deepEqual(restored.restore('legacy').plan, JSON.parse(JSON.stringify(oldPlan)))
  assert.deepEqual(restored.restore('cleared').plan.canvas, oldPlan.canvas)
  const row = reopened.prepare('SELECT document FROM executions WHERE id=?').get('current')!
  const document = String(row.document)
  t.diagnostic('Execution JSON bytes ' + Buffer.byteLength(original) + ' -> ' + Buffer.byteLength(document))
  assert.equal(document.split(note).length - 1, 1)
})
