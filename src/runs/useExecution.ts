import { t } from '../../shared/i18n'
import { serverMessage } from '../serverMessage'
import { useQueue, type QueueHooks } from './useQueue'
import { useEffect, useState, useRef } from 'react'
import { useReactFlow } from '@xyflow/react'
import { api, msg, usd } from '../api'
import { run, estimate, withModels, dependencies, inputs, type RunOptions } from '../../shared/graph/engine'
import type { Block, Data, Status, Canvas, Scope, Phase } from '../../shared/model'
type ExecutionHooks = QueueHooks & {
  patch: (id: string, part: Partial<Data>, execution: boolean) => void
  open: (panel: 'run' | 'settings') => void
  close: () => void
}
function executionInputs(canvas: Canvas, subscription: boolean) {
  return JSON.stringify({
    id: canvas.id,
    subscription,
    nodes: canvas.nodes.map(({ id, parentId, data }) => [id, parentId, data]),
    edges: canvas.edges.map(({ source, target }) => [source, target]),
  })
}
export function useExecution(initial: Status, hooks: ExecutionHooks) {
  const { now, defaults, toast, patch, open, close, addAssets, runtime } = hooks
  const queue = useQueue(hooks)
  const flow = useReactFlow<Block>()
  const [status, setStatus] = useState(initial)
  const current = now().nodes.filter((n) => n.selected)
  const choice = useRef<((asset: string) => void) | undefined>(undefined)
  const [phase, setPhase] = useState<Record<string, Phase>>({})
  const [busy, setBusy] = useState(false)
  const [lastJob, setLastJob] = useState<string>()
  const controller = useRef<AbortController | null>(null)
  const [proposal, setProposal] = useState<{
    options: RunOptions
    count: ReturnType<typeof estimate>
    inputs: string
    optimized: string[]
    plan?: ReturnType<typeof queue.prepare>
  }>()
  const [choosing, setChoosing] = useState<{ id: string; ids: string[] }>()
  const refreshId = useRef(0)
  function refresh() {
    const id = ++refreshId.current
    api
      .status()
      .then((next) => {
        if (refreshId.current === id) setStatus(next)
      })
      .catch((e) => {
        if (refreshId.current === id) toast(msg(e))
      })
  }
  useEffect(() => {
    if (runtime) refresh()
  }, [runtime])
  function executionCanvas() {
    const canvas = now()
    return status.chatgpt ? withModels(canvas, status.chatgpt.models, defaults()) : canvas
  }
  function stop() {
    controller.current?.abort()
    choice.current = undefined
    setChoosing(undefined)
  }
  function modified() {
    if (controller.current) {
      stop()
      toast(t('입력이 변경되어 실행을 중단했습니다.', 'Inputs changed. The run has stopped.'))
    }
    setPhase({})
  }
  function ask(scope: Scope, ids = current.map((n) => n.id), force = false) {
    close()
    if (controller.current || queue.busy) return
    const options = { scope, ids, force }
    try {
      const snapshot = executionCanvas()
      const count = estimate(snapshot, options, status.chatgpt?.models)
      if (count.cost > 0 && status.chatgpt && !status.chatgpt.models.length) {
        open('settings')
        toast(
          status.chatgpt.error
            ? serverMessage(status.chatgpt.error)
            : t(
                'ChatGPT 연결을 확인하고 모델을 새로고침하세요.',
                'Check your ChatGPT connection and refresh the models.',
              ),
        )
        return
      }
      if (count.cost > 0 && !status.chatgpt && !status.key) {
        open('settings')
        toast(
          t(
            '예상 생성 ' + count.images + '장 · 약 ' + usd(count.cost) + ' · API 키가 필요합니다.',
            'Images ' + count.images + ' · About ' + usd(count.cost) + ' · API key required.',
          ),
        )
        return
      }
      if (count.cost > 0 || count.requests > 1) {
        setProposal({
          options,
          count,
          optimized: dependencies(snapshot, options)
            .filter((step) => snapshot.nodes.find((n) => n.id === step.id)?.data.optimizeReferences)
            .flatMap((step) => inputs(snapshot, step.id).images),
          plan: runtime ? queue.prepare(snapshot, options) : undefined,
          inputs: executionInputs(snapshot, !!status.chatgpt),
        })
        open('run')
      } else void execute(snapshot, options)
    } catch (e) {
      toast(msg(e))
    }
  }
  function confirm() {
    if (!proposal) return
    const snapshot = executionCanvas()
    if (
      proposal.inputs !== executionInputs(snapshot, !!status.chatgpt) ||
      (proposal.count.cost > 0 && status.chatgpt && !status.chatgpt.models.length)
    ) {
      close()
      toast(
        status.chatgpt
          ? t(
              '모델 또는 입력이 변경되었습니다. 실행 설정을 다시 확인하세요.',
              'The model or inputs changed. Review the run settings again.',
            )
          : t(
              '입력이 변경되었습니다. 실행 전에 예상 비용을 다시 확인해 주세요.',
              'Inputs changed. Review the estimate before running.',
            ),
      )
      return
    }
    void execute(snapshot, proposal.options, proposal.plan)
  }
  async function execute(snapshot: Canvas, options: RunOptions, plan?: ReturnType<typeof queue.prepare>) {
    if (controller.current) return
    close()
    if (runtime) return queue.submit(snapshot, options, plan)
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
          setLastJob(req.id)
          addAssets(reply.assets)
          if (!status.chatgpt) refresh()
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
      toast(t('실행이 완료되었습니다.', 'Run complete.'))
    } catch (e) {
      if (ac.signal.aborted)
        toast(
          status.chatgpt
            ? t(
                '실행을 중단했습니다. 보낸 요청은 구독 사용량에 포함될 수 있습니다.',
                'Run stopped. Sent requests may count toward your ChatGPT allowance.',
              )
            : t(
                '실행을 중단했습니다. 전송된 요청에는 비용이 발생할 수 있습니다.',
                'Run stopped. Sent requests may still incur charges.',
              ),
        )
      else toast(msg(e))
    } finally {
      choice.current = undefined
      setChoosing(undefined)
      setBusy(false)
      controller.current = null
      if (!status.chatgpt || ac.signal.aborted) refresh()
    }
  }
  function resume(nodeId: string, assetId: string) {
    if (choosing?.id !== nodeId || !choosing.ids.includes(assetId)) return
    choice.current?.(assetId)
    choice.current = undefined
    setChoosing(undefined)
  }
  const session = runtime ? queue : { phase, busy, choosing, resume, stop }
  function historyKey(canvas: string, node: string) {
    if (!runtime) return lastJob
    return queue.runs
      .filter((run) => run.canvas === canvas && run.steps.some((s) => s.id === node && s.state === 'success'))
      .map((run) => run.id)
      .join(',')
  }
  return { ...session, queue, proposal, status, ask, confirm, modified, refresh, historyKey }
}
