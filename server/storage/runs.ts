import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { Canvas, Data, GPTDefaults } from '../../shared/model.ts'
import type { Change, RunView, StepState } from '../../shared/runtime.ts'
import { applyChange, inputsKey, outputOf } from '../../shared/runtime.ts'
import type { dependencies, RunOptions } from '../../shared/graph/engine.ts'
import { Problem } from '../jobs.ts'
import { atomic } from './transaction.ts'
import type { Documents } from './documents.ts'

export type Plan = {
  id: string
  canvas: Canvas
  source: Canvas
  defaults?: GPTDefaults
  options: RunOptions
  steps: ReturnType<typeof dependencies>
}
export type Step = Plan['steps'][number] & {
  state: StepState
  attempts: string[]
  retryToken?: string
  error?: string
  candidates?: string[]
  output?: Change['output']
  detached?: boolean
}
export type Execution = {
  id: string
  created: number
  plan: Plan
  steps: Step[]
  cancelled: boolean
}

const executionFields = ['model', 'effort', 'history'] as const
type Field = (typeof executionFields)[number]
type Override = { index: number; field: Field; value?: Data[Field] }
type StoredPlan = Omit<Plan, 'canvas'> & { overrides: Override[] }

function encodePlan({ canvas, ...plan }: Plan) {
  const overrides: Override[] = []
  for (const [index, { data }] of canvas.nodes.entries()) {
    const source = plan.source.nodes[index].data
    for (const field of executionFields) {
      if (!isDeepStrictEqual(data[field], source[field])) overrides.push({ index, field, value: data[field] })
    }
  }
  return JSON.stringify({ ...plan, overrides })
}

function decodePlan(document: string): Plan {
  const saved: Plan | StoredPlan = JSON.parse(document)
  if ('canvas' in saved) return saved
  const { overrides, ...plan } = saved
  const canvas = structuredClone(plan.source)
  for (const { index, field, value } of overrides) {
    const data = canvas.nodes[index].data
    if (value === undefined) delete data[field]
    else Object.assign(data, { [field]: value })
  }
  return { ...plan, canvas }
}

export function stateOf(r: Execution): StepState {
  if (r.cancelled) return 'stopped'
  const states = new Set(r.steps.map((s) => s.state))
  for (const state of ['uncertain', 'choosing', 'running', 'waiting', 'failed'] as const)
    if (states.has(state)) return state
  return 'success'
}

function summary(r: Execution): RunView {
  const { canvas } = r.plan
  const titles = new Map(canvas.nodes.map((n) => [n.id, n.data.title]))
  return {
    id: r.id,
    canvas: canvas.id,
    name: canvas.name,
    created: r.created,
    state: stateOf(r),
    detached: r.steps.some((s) => s.detached),
    steps: r.steps.map(({ id, state, candidates, error, retryToken, detached, output }) => ({
      id,
      state,
      candidates,
      error,
      retryToken,
      title: titles.get(id)!,
      resultText: detached ? output?.resultText : undefined,
    })),
  }
}

function changeFor({ canvas, source, defaults }: Plan, step: Step, output = step.output): Change | undefined {
  if (!output) return
  return {
    canvas: canvas.id,
    node: step.id,
    expected: inputsKey(source, step.id, defaults),
    output,
    invalidate: !output.partial && !!(step.attempts.length || step.candidates),
  }
}

function advance(plan: Plan, patch: Change) {
  const { canvas, source, defaults } = plan
  const target = source.nodes.find((n) => n.id === patch.node)!
  Object.assign(target.data, outputOf(patch.output))
  plan.canvas = applyChange(canvas, { ...patch, expected: inputsKey(canvas, patch.node, defaults) }, defaults)
}

export function runStore(db: DatabaseSync, docs: Documents) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS executions(
      id TEXT PRIMARY KEY, plan_id TEXT UNIQUE NOT NULL, created INTEGER NOT NULL,
      document TEXT NOT NULL, state TEXT NOT NULL, summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS run_steps(
      run TEXT NOT NULL REFERENCES executions(id), node TEXT NOT NULL,
      value TEXT NOT NULL, PRIMARY KEY(run,node));
    CREATE TABLE IF NOT EXISTS latest_execution(
      canvas TEXT NOT NULL, node TEXT NOT NULL, run TEXT NOT NULL, PRIMARY KEY(canvas,node));
    CREATE TABLE IF NOT EXISTS attempts(
      job TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES executions(id), node TEXT NOT NULL, position INTEGER NOT NULL);
  `)
  const stepRow = db.prepare('INSERT OR REPLACE INTO run_steps VALUES(?,?,?)')
  const update = db.prepare('UPDATE executions SET state=?, summary=? WHERE id=?')
  const append = db.prepare('INSERT INTO run_events(run,node,state,patch,assets) VALUES(?,?,?,?,?)')
  const owner = db.prepare('SELECT run FROM latest_execution WHERE canvas=? AND node=?')
  const listeners = new Set<() => void>()
  function notify() {
    for (const listener of listeners) listener()
  }
  function previous(id: string, plan: string) {
    const prior = db.prepare('SELECT id, plan_id FROM executions WHERE id=? OR plan_id=?').get(id, plan)
    if (prior && (prior.id !== id || prior.plan_id !== plan))
      throw new Problem(409, '이미 사용한 작업 ID입니다.')
    return !!prior
  }
  function create(id: string, plan: Plan) {
    const r: Execution = {
      id,
      created: Date.now(),
      plan,
      cancelled: false,
      steps: plan.steps.map((s) => ({ ...s, state: 'waiting', attempts: [] })),
    }
    atomic(db, () => {
      db.prepare('INSERT INTO executions VALUES(?,?,?,?,?,?)').run(
        id,
        plan.id,
        r.created,
        encodePlan(plan),
        'waiting',
        JSON.stringify(summary(r)),
      )
      const latest = db.prepare('INSERT OR REPLACE INTO latest_execution VALUES(?,?,?)')
      for (const step of r.steps) {
        stepRow.run(id, step.id, JSON.stringify(step))
        latest.run(plan.canvas.id, step.id, id)
      }
      append.run(id, null, 'waiting', null, null)
    })
    notify()
    return r
  }
  function restore(id: string): Execution {
    const row = db.prepare('SELECT * FROM executions WHERE id=?').get(id)
    if (!row) throw new Problem(404, '작업을 찾을 수 없습니다.')
    const plan = decodePlan(String(row.document))
    const steps: Step[] = db
      .prepare('SELECT value FROM run_steps WHERE run=? ORDER BY rowid')
      .all(id)
      .map((s) => JSON.parse(String(s.value)))
    const byId = new Map(steps.map((s) => [s.id, s]))
    const ordered = plan.steps.map((s) => byId.get(s.id)!)
    for (const step of ordered) {
      const patch = changeFor(plan, step)
      if (patch) advance(plan, patch)
    }
    return { id, created: Number(row.created), plan, steps: ordered, cancelled: row.state === 'stopped' }
  }
  function save(
    r: Execution,
    step: Step,
    changed = false,
    assets: string[] = [],
    partial?: Change['output'],
  ) {
    const { canvas } = r.plan
    const patch = changed || partial ? changeFor(r.plan, step, partial) : undefined
    atomic(db, () => {
      if (patch && (step.detached || owner.get(canvas.id, step.id)?.run !== r.id || !docs.attach(patch)))
        step.detached = true
      stepRow.run(r.id, step.id, JSON.stringify(step))
      update.run(stateOf(r), JSON.stringify(summary(r)), r.id)
      append.run(
        r.id,
        step.id,
        step.state,
        patch && !step.detached ? JSON.stringify(patch) : null,
        assets.length ? JSON.stringify(assets) : null,
      )
    })
    // A new plan resumes the document's partial. This run must replay its saved attempts from the original inputs.
    if (changed && patch) advance(r.plan, patch)
    notify()
  }
  function reserve(r: Execution, step: Step, id: string) {
    step.attempts.push(id)
    atomic(db, () => {
      db.prepare('INSERT INTO attempts VALUES(?,?,?,?)').run(id, r.id, step.id, step.attempts.length - 1)
      stepRow.run(r.id, step.id, JSON.stringify(step))
    })
  }
  function retry(r: Execution, step: Step) {
    const last = step.attempts.at(-1)
    if (last && !job.get(last)?.reply) step.attempts.pop()
    step.state = 'waiting'
    delete step.error
    delete step.retryToken
    atomic(db, () => {
      for (const child of r.steps) {
        if (child !== step && (child.state !== 'stopped' || !child.parents.includes(step.id))) continue
        child.state = 'waiting'
        stepRow.run(r.id, child.id, JSON.stringify(child))
      }
      update.run(stateOf(r), JSON.stringify(summary(r)), r.id)
      append.run(r.id, step.id, 'waiting', null, null)
    })
    notify()
  }
  function cancel(r: Execution) {
    r.cancelled = true
    atomic(db, () => {
      for (const step of r.steps) {
        if (step.state === 'success' || step.state === 'failed') continue
        step.state = 'stopped'
        delete step.candidates
        stepRow.run(r.id, step.id, JSON.stringify(step))
      }
      update.run('stopped', JSON.stringify(summary(r)), r.id)
      append.run(r.id, null, 'stopped', null, null)
    })
    notify()
  }
  function recent() {
    const rows = db
      .prepare(
        `SELECT summary FROM executions WHERE state IN ('waiting','running','choosing','uncertain')
      OR rowid IN (SELECT rowid FROM executions ORDER BY rowid DESC LIMIT 25) ORDER BY rowid DESC`,
      )
      .all()
    return rows.map((row) => {
      const view: RunView = JSON.parse(String(row.summary))
      for (const step of view.steps) {
        if (!step.retryToken) continue
        const last = db
          .prepare(
            `SELECT request FROM jobs JOIN attempts ON jobs.id=attempts.job
          WHERE attempts.run=? AND attempts.node=? ORDER BY attempts.rowid DESC LIMIT 1`,
          )
          .get(view.id, step.id)
        if (last) {
          const { prompt, images, model, effort, optimizeReferences } = JSON.parse(String(last.request))
          step.attempt = { prompt, images, model, effort, optimizeReferences }
        }
      }
      return view
    })
  }
  const job = db.prepare('SELECT reply,error,status,request,cost FROM jobs WHERE id=?')
  function prior(id: string) {
    const row = job.get(id)
    if (!row || row.reply || row.error) return row
    const request = JSON.parse(String(row.request))
    if (!['generate', 'upscale'].includes(request.kind)) return row
    const files = db
      .prepare("SELECT metadata FROM assets WHERE json_extract(metadata,'$.jobId')=? ORDER BY rowid")
      .all(id)
    if (files.length !== (request.kind === 'upscale' ? 1 : request.count)) return row
    row.reply = JSON.stringify({
      assets: files.map((file) => JSON.parse(String(file.metadata))),
      cost: row.cost,
    })
    db.prepare('UPDATE jobs SET reply=? WHERE id=? AND reply IS NULL').run(row.reply, id)
    return row
  }
  return {
    previous,
    create,
    restore,
    save,
    cancel,
    reserve,
    listeners,
    retry,
    prior,
    pending: () =>
      db
        .prepare(
          "SELECT id FROM executions WHERE state IN ('waiting','running','choosing','uncertain') ORDER BY rowid",
        )
        .all()
        .map((row) => restore(String(row.id))),
    recent,
  }
}
