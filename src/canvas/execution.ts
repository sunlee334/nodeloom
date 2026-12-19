import { useState, useRef } from 'react'
import { useReactFlow } from '@xyflow/react'
import { api, msg, usd } from '../api'
import { run, estimate, type RunOptions } from './engine'
import type { Block, Asset, Data, Status, Canvas, Scope, Phase } from '../../shared/model'
type ExecutionHooks = {
  now: () => Canvas
  toast: (text: string) => void
  patch: (id: string, part: Partial<Data>, execution: boolean) => void
  open: (panel: 'run' | 'settings') => void
  close: () => void
  addAssets: (assets: Asset[]) => void
}
function executionInputs(canvas: Canvas) {
  return JSON.stringify({
    id: canvas.id,
    nodes: canvas.nodes.map(({ id, parentId, data }) => [id, parentId, data]),
    edges: canvas.edges.map(({ source, target }) => [source, target]),
  })
}
export function useExecution(initial: Status, { now, toast, patch, open, close, addAssets }: ExecutionHooks) {
  const flow = useReactFlow<Block>()
  const [status, setStatus] = useState(initial)
  const current = now().nodes.filter((n) => n.selected)
  const choice = useRef<((asset: string) => void) | undefined>(undefined)
  const [phase, setPhase] = useState<Record<string, Phase>>({})
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const [proposal, setProposal] = useState<{
    options: RunOptions
    count: ReturnType<typeof estimate>
    inputs: string
  }>()
  const [choosing, setChoosing] = useState<{ id: string; ids: string[] }>()
  function refresh() {
    api
      .status()
      .then(setStatus)
      .catch((e) => toast(msg(e)))
  }
  function stop() {
    controller.current?.abort()
    choice.current = undefined
    setChoosing(undefined)
  }
  function modified() {
    if (controller.current) {
      stop()
      toast('입력이 변경되어 실행을 중단했습니다.')
    }
    setPhase({})
  }
  function ask(scope: Scope, ids = current.map((n) => n.id), force = false) {
    close()
    if (controller.current) return
    const options = { scope, ids, force }
    try {
      const snapshot = now()
      const count = estimate(snapshot, options)
      if (count.cost > 0 && !status.key) {
        open('settings')
        toast('예상 생성 ' + count.images + '장 · 약 ' + usd(count.cost) + ' · API 키가 필요합니다.')
        return
      }
      if (count.cost > 0 || count.requests > 1) {
        setProposal({ options, count, inputs: executionInputs(snapshot) })
        open('run')
      } else void execute(snapshot, options)
    } catch (e) {
      toast(msg(e))
    }
  }
  function confirm() {
    if (!proposal) return
    const snapshot = now()
    if (proposal.inputs !== executionInputs(snapshot)) {
      close()
      toast('입력이 변경되었습니다. 실행 전에 예상 비용을 다시 확인해 주세요.')
      return
    }
    void execute(snapshot, proposal.options)
  }
  async function execute(snapshot: Canvas, options: RunOptions) {
    if (controller.current) return
    close()
    const ac = new AbortController()
    controller.current = ac
    setBusy(true)
    setPhase({})
    try {
      await run(snapshot, options, {
        signal: ac.signal,
        phase: (id, p) => setPhase((prev) => ({ ...prev, [id]: p })),
        patch: (id, part) => patch(id, part, true),
        job: async (req) => {
          const reply = await api.job(req, ac.signal)
          addAssets(reply.assets)
          refresh()
          return reply
        },
        choose: (id, ids) =>
          new Promise((resolve) => {
            choice.current = resolve
            setChoosing({ id, ids })
            const n = flow.getNode(id)
            if (n) void flow.fitView({ nodes: [n], maxZoom: 1, padding: 0.12, duration: 200 })
          }),
      })
      toast('실행이 완료되었습니다.')
    } catch (e) {
      if (ac.signal.aborted) toast('실행을 중단했습니다. 전송된 요청에는 비용이 발생할 수 있습니다.')
      else toast(msg(e))
    } finally {
      choice.current = undefined
      setChoosing(undefined)
      setBusy(false)
      controller.current = null
      refresh()
    }
  }
  function resume(assetId: string) {
    choice.current?.(assetId)
    choice.current = undefined
    setChoosing(undefined)
  }
  return { phase, busy, choosing, proposal, status, ask, confirm, resume, stop, modified, refresh }
}
