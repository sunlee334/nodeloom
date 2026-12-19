import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Canvas } from '../../shared/model.ts'
import { inputsKey } from '../../shared/runtime.ts'
import { dependencies, estimate } from '../../shared/graph/engine.ts'
import { id, Problem } from '../jobs.ts'
import type { Documents } from '../storage/documents.ts'
import { canvas, gptChoice, validLinks } from '../storage/history.ts'
import type { Plan } from '../storage/runs.ts'

const graph = canvas.refine(validLinks).transform((c) => c as Canvas)
const review = z.object({
  canvas: graph,
  source: graph.optional(),
  defaults: z.object({ image: gptChoice.optional(), text: gptChoice.optional() }).optional(),
  options: z.object({
    scope: z.enum(['node', 'until', 'from', 'selected', 'all']),
    ids: z.array(id),
    force: z.boolean().optional(),
  }),
})
export const conflict = () => new Problem(409, '작업 상태가 변경되었습니다. 다시 확인하세요.')

export function planner(docs: Documents) {
  const plans = new Map<string, { plan: Plan; expires: number }>()
  function prepare(body: unknown) {
    const input = review.parse(body)
    if (input.source) {
      const projected = input.source.nodes.map((node, index) => {
        if (!['generate', 'assistant', 'analyze'].includes(node.data.kind)) return node
        const effective = input.canvas.nodes[index]?.data
        return { ...node, data: { ...node.data, model: effective?.model, effort: effective?.effort } }
      })
      const restored = JSON.parse(JSON.stringify({ ...input.source, nodes: projected }))
      if (!isDeepStrictEqual(restored, input.canvas)) throw conflict()
    }
    const steps = dependencies(input.canvas, input.options)
    const count = estimate(input.canvas, input.options)
    const plan = { ...input, id: randomUUID(), source: input.source ?? structuredClone(input.canvas), steps }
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
    if (
      !c ||
      plan.steps.some((s) => inputsKey(c, s.id, current?.gpt) !== inputsKey(plan.source, s.id, plan.defaults))
    )
      throw conflict()
    return plan
  }
  return { prepare, approved, remove: (token: string) => plans.delete(token) }
}
