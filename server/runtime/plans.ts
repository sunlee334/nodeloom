import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Canvas } from '../../shared/model.ts'
import { inputsKey } from '../../shared/runtime.ts'
import { dependencies, estimate, InputError } from '../../shared/graph/engine.ts'
import { id, Problem } from '../jobs.ts'
import type { Documents } from '../storage/documents.ts'
import { canvas, gptChoice, validLinks } from '../storage/history.ts'
import type { Plan } from '../storage/runs.ts'

const graph = canvas.refine(validLinks).transform((c) => c as Canvas)
// Older clients put the unavailable-model marker in a second, resolved canvas.
const effort = z.union([id, z.literal('')])
const node = canvas.shape.nodes.element
const resolved = canvas
  .extend({
    nodes: z.array(node.extend({ data: node.shape.data.extend({ effort: effort.optional() }) })),
  })
  .refine(validLinks)
  .transform((c) => c as Canvas)
const review = z.object({
  canvas: resolved.optional(),
  source: graph.optional(),
  effective: z.array(z.strictObject({ id, model: id, effort })).optional(),
  defaults: z.object({ image: gptChoice.optional(), text: gptChoice.optional() }).optional(),
  options: z.object({
    scope: z.enum(['node', 'until', 'from', 'selected', 'all']),
    ids: z.array(id),
    force: z.boolean().optional(),
  }),
})
export const conflict = () => new Problem(409, '작업 상태가 변경되었습니다. 다시 확인하세요.')

function executionCanvas({ canvas, source, effective }: z.infer<typeof review>): Canvas {
  if (effective) {
    if (!source || canvas) throw conflict()
    const execution = structuredClone(source)
    const nodes = new Map(execution.nodes.map((n) => [n.id, n.data]))
    for (const { id, model, effort } of effective) {
      const data = nodes.get(id)
      if (!data || !['generate', 'assistant', 'analyze'].includes(data.kind)) throw conflict()
      data.model = model
      data.effort = effort
      nodes.delete(id)
    }
    return execution
  }

  if (!canvas) throw conflict()
  if (source) {
    const projected = source.nodes.map((node, index) => {
      if (!['generate', 'assistant', 'analyze'].includes(node.data.kind)) return node
      const resolved = canvas.nodes[index]?.data
      return { ...node, data: { ...node.data, model: resolved?.model, effort: resolved?.effort } }
    })
    const restored = JSON.parse(JSON.stringify({ ...source, nodes: projected }))
    if (!isDeepStrictEqual(restored, canvas)) throw conflict()
  }
  return canvas
}

export function planner(docs: Documents) {
  const plans = new Map<string, { plan: Plan; expires: number }>()
  function prepare(body: unknown) {
    const input = review.parse(body)
    const { source, options, defaults } = input
    const execution = executionCanvas(input)
    const steps = dependencies(execution, options)
    let count
    try {
      count = estimate(execution, options)
    } catch (error) {
      if (error instanceof InputError) throw new Problem(400, error.message)
      throw error
    }
    const plan = {
      canvas: execution,
      options,
      defaults,
      id: randomUUID(),
      source: source ?? structuredClone(execution),
      steps,
    }
    if (
      plan.source.id !== plan.canvas.id ||
      !steps.every((s) => plan.source.nodes.some((n) => n.id === s.id))
    )
      throw conflict()
    for (const [id, item] of plans) if (item.expires <= Date.now() || plans.size >= 50) plans.delete(id)
    plans.set(plan.id, { plan, expires: Date.now() + 600000 })
    return { id: plan.id, count }
  }
  function approved(token: string) {
    const pending = plans.get(token)
    if (!pending || pending.expires < Date.now()) throw conflict()
    const { plan } = pending
    const current = docs.get()
    const c = current?.canvases.find((item) => item.id === plan.canvas.id)
    if (!c) throw conflict()
    for (const { id } of plan.steps) {
      if (inputsKey(c, id, current?.gpt) !== inputsKey(plan.source, id, plan.defaults)) throw conflict()
      const saved = c.nodes.find((n) => n.id === id)?.data
      if (!saved) throw conflict()
      if (plan.options.force) {
        const target = plan.canvas.nodes.find((n) => n.id === id)?.data
        if (target?.kind === 'generate' || target?.kind === 'upscale') target.history = saved.history
      } else {
        const expected = plan.source.nodes.find((n) => n.id === id)?.data.partial
        if (!isDeepStrictEqual(saved.partial, expected)) throw conflict()
      }
    }
    return plan
  }
  return { prepare, approved, remove: (token: string) => plans.delete(token) }
}
