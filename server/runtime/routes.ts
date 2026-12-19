import type { DatabaseSync } from 'node:sqlite'
import type { Express } from 'express'
import { z } from 'zod'
import { id } from '../jobs.ts'
import type { library } from '../storage/assets.ts'
import type { Documents } from '../storage/documents.ts'
import { runStore } from '../storage/runs.ts'
import { planner, conflict } from './plans.ts'
import { scheduler, type Dispatch } from './scheduler.ts'

const action = z.object({ node: id, asset: id })
export function installRuntime(
  app: Express,
  db: DatabaseSync,
  docs: Documents,
  assets: ReturnType<typeof library>,
  dispatch: Dispatch,
  legacyBusy: () => boolean,
) {
  const store = runStore(db, docs)
  const plans = planner(docs)
  const runtime = scheduler(store, dispatch, legacyBusy, assets.resolve)
  app.post('/api/plans', (req, res) => {
    res.json(plans.prepare(req.body))
  })
  app.post('/api/runs', (req, res) => {
    const { id: key, plan: token } = z.object({ id: z.uuid(), plan: z.uuid() }).parse(req.body)
    if (!store.previous(key, token)) {
      runtime.submit(store.create(key, plans.approved(token)))
      plans.remove(token)
    }
    res.status(202).json({ id: key })
  })
  app.get('/api/runs', (req, res) => {
    const after = z.coerce
      .number()
      .int()
      .min(0)
      .parse(req.query.after ?? docs.cursor())
    const { cursor, changes, ids } = docs.changes(after)
    res.json({
      cursor,
      changes,
      assets: ids.map((id) => assets.get(id).asset),
      runs: store.recent(),
      paused: runtime.paused() ? 'gpt' : undefined,
    })
  })
  app.get('/api/runs/events', (_req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
    const notify = () => res.write('data: ' + docs.cursor() + '\n\n')
    store.listeners.add(notify)
    notify()
    const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 15000)
    res.on('close', () => {
      clearInterval(heartbeat)
      store.listeners.delete(notify)
    })
  })
  app.post('/api/runs/:id/cancel', (req, res) => {
    runtime.cancel(req.params.id)
    res.json({ id: req.params.id })
  })
  app.post('/api/runs/:id/choose', (req, res) => {
    const { node, asset } = action.parse(req.body)
    const r = runtime.find(req.params.id)
    const step = r.steps.find((s) => s.id === node)
    if (!step?.candidates?.includes(asset) || r.cancelled) throw conflict()
    if (step.state === 'choosing') {
      step.state = 'success'
      step.output = { ...step.output, selected: asset }
      store.save(r, step, true)
      runtime.finish(r)
      runtime.wake()
    } else if (step.state !== 'success' || step.output?.selected !== asset) throw conflict()
    res.json({ id: r.id })
  })
  app.post('/api/runs/:id/retry', (req, res) => {
    const { node, retryToken } = z
      .object({ node: id, retryToken: z.uuid(), confirmed: z.literal(true) })
      .parse(req.body)
    const r = runtime.find(req.params.id)
    const step = r.steps.find((s) => s.id === node)
    if (
      !step ||
      step.retryToken !== retryToken ||
      r.cancelled ||
      !['failed', 'uncertain'].includes(step.state)
    )
      throw conflict()
    store.retry(r, step)
    runtime.submit(r)
    res.json({ id: r.id })
  })
  return runtime
}
