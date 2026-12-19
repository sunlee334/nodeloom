import { randomUUID } from 'node:crypto'
import type { RunJob } from '../../shared/history.ts'
import { canAdmitLocal, memoryFor } from './resources.ts'
import type { Asset, Data, Reply } from '../../shared/model.ts'
import { outputOf } from '../../shared/runtime.ts'
import { run } from '../../shared/graph/engine.ts'
import { Problem } from '../jobs.ts'
import { UnsentJob } from '../subscription.ts'
import { stateOf, type runStore, type Execution, type Step } from '../storage/runs.ts'
import { conflict } from './plans.ts'

export type Dispatch = (job: RunJob, signal: AbortSignal) => Promise<Reply>

export function scheduler(
  store: ReturnType<typeof runStore>,
  dispatch: Dispatch,
  legacyBusy: () => boolean,
  resolve: (ids: string[]) => Asset[],
) {
  const queue = new Map<string, Execution>()
  const workers = new Map<Step, { controller: AbortController; external: boolean; memory: number }>()
  let editingUntil = 0
  let scheduled = false

  function wake() {
    if (scheduled) return
    scheduled = true
    setImmediate(pump)
  }
  function finish(r: Execution) {
    if (['stopped', 'success', 'failed'].includes(stateOf(r))) queue.delete(r.id)
  }
  function paused() {
    return [...queue.values()].some((r) => r.steps.some((s) => s.state === 'uncertain'))
  }

  async function execute(r: Execution, step: Step, external: boolean, memory: number) {
    const controller = new AbortController()
    const { signal } = controller
    workers.set(step, { controller, external, memory })
    const { canvas, options } = r.plan
    const result: Data = { ...canvas.nodes.find((node) => node.id === step.id)!.data }
    let position = 0
    let uncertain = false
    let flight: Promise<Reply> | undefined
    const received: string[] = []
    try {
      step.state = 'running'
      store.save(r, step)
      await run(
        canvas,
        { scope: 'node', ids: [step.id], force: options.force },
        {
          signal,
          phase: () => {},
          patch(node, change) {
            if (node !== step.id) return
            Object.assign(result, change)
            if (change.partial) store.save(r, step, false, received.splice(0), outputOf(result))
          },
          async job(request) {
            signal.throwIfAborted()
            const saved = step.attempts[position++]
            if (saved) {
              const prior = store.prior(saved)
              if (!prior?.reply) throw conflict()
              const reply: Reply = JSON.parse(String(prior.reply))
              received.push(...reply.assets.map((a) => a.id))
              return reply
            }
            store.reserve(r, step, request.id)
            try {
              flight = dispatch(request, signal)
              const reply = await flight
              received.push(...reply.assets.map((a) => a.id))
              return reply
            } catch (error) {
              uncertain =
                external &&
                !(error instanceof UnsentJob) &&
                (!(error instanceof Problem) || error.status >= 500 || error.status === 429)
              throw error
            }
          },
          async choose(_, ids) {
            step.candidates = ids
            step.state = 'choosing'
            step.output = outputOf(result)
            store.save(r, step, true, received)
            controller.abort()
            throw signal.reason
          },
        },
        r.id + '/' + step.id,
      )
      signal.throwIfAborted()
      step.output = outputOf(result)
      step.state = 'success'
      store.save(r, step, true, received)
    } catch (error) {
      if (!signal.aborted) {
        step.state = uncertain ? 'uncertain' : 'failed'
        step.retryToken = randomUUID()
        step.error = error instanceof Error ? error.message : '실행에 실패했습니다.'
        store.save(r, step, false, received)
      }
    } finally {
      if (signal.aborted) await flight?.catch(() => {})
      workers.delete(step)
      finish(r)
      wake()
    }
  }

  function pump() {
    scheduled = false
    if (legacyBusy()) return
    const active = [...workers.values()]
    let gpt = active.some((w) => w.external) || paused()
    const editing = Date.now() < editingUntil
    const available = process.availableMemory()
    let reserved = active.reduce((sum, w) => sum + w.memory, 0)
    let local = active.filter((w) => !w.external).length
    for (const r of [...queue.values()]) {
      const byId = new Map(r.steps.map((step) => [step.id, step]))
      for (const step of r.steps) {
        if (step.state !== 'waiting') continue
        const parents = step.parents.map((id) => byId.get(id)!)
        if (parents.some((p) => p.state === 'failed' || p.state === 'stopped')) {
          step.state = 'stopped'
          store.save(r, step)
          continue
        }
        if (parents.some((p) => p.state !== 'success')) continue
        const kind = r.plan.canvas.nodes.find((n) => n.id === step.id)!.data.kind
        const external = ['assistant', 'generate', 'analyze'].includes(kind)
        if (external && gpt) continue
        const memory = kind === 'upscale' ? memoryFor(r.plan.canvas, step.id, resolve) : 0
        if (external) gpt = true
        else {
          if (!canAdmitLocal(local, reserved, memory, editing, available)) continue
          reserved += memory
          local++
        }
        void execute(r, step, external, memory)
        queue.delete(r.id)
        queue.set(r.id, r)
        wake()
        break
      }
      finish(r)
    }
  }

  for (const r of store.pending()) {
    for (const step of r.steps) {
      if (step.state !== 'running') continue
      const last = step.attempts.at(-1)
      const prior = last && store.prior(last)
      const external = r.plan.canvas.nodes.find((node) => node.id === step.id)?.data.kind !== 'upscale'
      if (prior && !prior.reply && external) {
        step.state = 'uncertain'
        step.retryToken = randomUUID()
        step.error = '이미 전송했을 수 있습니다. 구독 사용량을 확인하세요.'
      } else {
        if (last && (!prior || !prior.reply)) step.attempts.pop()
        step.state = 'waiting'
      }
      store.save(r, step)
    }
    queue.set(r.id, r)
  }
  wake()

  function cancel(id: string) {
    const r = queue.get(id)
    if (!r) {
      store.restore(id)
      return
    }
    store.cancel(r)
    queue.delete(r.id)
    for (const step of r.steps) workers.get(step)?.controller.abort()
    wake()
  }
  function submit(r: Execution) {
    queue.set(r.id, r)
    wake()
  }
  return {
    submit,
    cancel,
    finish,
    paused,
    find: (id: string) => queue.get(id) ?? store.restore(id),
    wake,
    processing: () => workers.size > 0 || paused(),
    editing: () => {
      editingUntil = Date.now() + 750
    },
  }
}
