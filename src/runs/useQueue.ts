import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { api, msg, uid } from '../api'
import { t } from '../../shared/i18n'
import type { Asset, Canvas, GPTDefaults, Phase } from '../../shared/model'
import type { RunFeed, RunView } from '../../shared/runtime'
import { estimate, type RunOptions } from '../../shared/graph/engine'

export type QueueHooks = {
  runtime: boolean
  receive: (feed: RunFeed) => void
  cursor: () => number
  flush: () => Promise<boolean>
  toast: (text: string) => void
  addAssets: (assets: Asset[]) => void
  now: () => Canvas
  defaults: () => GPTDefaults | undefined
}

export function pending(run: RunView) {
  return ['waiting', 'running', 'uncertain', 'choosing'].includes(run.state)
}
type Submission = { id?: string; stopped: boolean; accepted?: boolean }

export function useQueue(hooks: QueueHooks) {
  const { runtime, now, defaults, flush, toast } = hooks
  const [runs, setRuns] = useState<RunView[]>([])
  const [offline, setOffline] = useState(false)
  const submissions = useRef(new Map<string, Submission>())
  const cancelling = useRef(new Set<string>())
  const [submitting, setSubmitting] = useState(new Map<string, string | undefined>())
  const [stopTargets, setStopTargets] = useState(new Map<string, string>())
  const reload = useRef(() => {})
  function syncSubmitting() {
    setSubmitting(new Map([...submissions.current].map(([canvas, request]) => [canvas, request.id])))
  }
  function release(canvas: string, request: Submission) {
    if (submissions.current.get(canvas) !== request) return
    submissions.current.delete(canvas)
    syncSubmitting()
  }
  function track(canvas: string, id: string) {
    setStopTargets((targets) => new Map(targets).set(canvas, id))
  }
  useEffect(() => {
    for (const [canvas, request] of submissions.current) {
      if (!request.accepted) continue
      const run = runs.find((r) => r.id === request.id)
      if (!run) continue
      if (pending(run)) track(canvas, run.id)
      release(canvas, request)
    }
  }, [runs, submitting])
  function stopRun(canvas: string, id: string) {
    track(canvas, id)
    return action(id, 'cancel')
  }
  function cancelSubmitted(canvas: string, request: Submission) {
    if (!request.id) return
    const id = request.id
    if (request.accepted) {
      request.stopped = false
      return stopRun(canvas, id)
    }
    request.id = undefined
    return stopRun(canvas, id).finally(() => release(canvas, request))
  }
  const refresh = useEffectEvent(async (valid: () => boolean) => {
    const acceptedBeforeFetch = [...submissions.current].filter(([, request]) => request.accepted)
    const feed = await api.runs(hooks.cursor())
    if (!valid()) return
    if (feed.assets.length) hooks.addAssets(feed.assets)
    hooks.receive(feed)
    setRuns(feed.runs)
    for (const [canvas, request] of acceptedBeforeFetch) {
      if (!feed.runs.some((r) => r.id === request.id)) release(canvas, request)
    }
    setStopTargets(
      (targets) =>
        new Map(
          feed.runs.filter((r) => targets.get(r.canvas) === r.id && pending(r)).map((r) => [r.canvas, r.id]),
        ),
    )
    for (const run of feed.runs) {
      const request = submissions.current.get(run.canvas)
      if (request?.stopped && request.id === run.id) void cancelSubmitted(run.canvas, request)
    }
    setOffline(false)
  })
  useEffect(() => {
    if (!runtime) return
    const source = new EventSource('/api/runs/events')
    let alive = true,
      reading = false,
      again = false,
      timer = 0
    async function sync() {
      if (reading) {
        again = true
        return
      }
      reading = true
      try {
        do {
          again = false
          await refresh(() => alive)
        } while (again && alive)
      } catch {
        if (alive) {
          setOffline(true)
          clearTimeout(timer)
          timer = window.setTimeout(sync, 2000)
        }
      } finally {
        reading = false
      }
    }
    reload.current = sync
    source.onmessage = sync
    source.onerror = () => setOffline(true)
    return () => {
      alive = false
      source.close()
      clearTimeout(timer)
    }
  }, [runtime])

  function prepare(canvas: Canvas, options: RunOptions) {
    const source = now()
    const settings = defaults()
    return api.plan(canvas, source, settings, options).then(
      (value) => ({ value }),
      (error) => ({ error }),
    )
  }
  async function submit(canvas: Canvas, options: RunOptions, plan?: ReturnType<typeof prepare>) {
    if (submissions.current.has(canvas.id)) return
    const request: Submission = { stopped: false }
    submissions.current.set(canvas.id, request)
    syncSubmitting()
    try {
      const [prepared, saved] = await Promise.all([plan ?? prepare(canvas, options), flush()])
      if (request.stopped) return
      if (!saved) throw new Error(t('저장 후 다시 실행하세요.', 'Save your changes before running.'))
      if ('error' in prepared) throw prepared.error
      const { id, count } = prepared.value
      const reviewed = estimate(canvas, options)
      if (
        count.images !== reviewed.images ||
        count.requests !== reviewed.requests ||
        count.cost !== reviewed.cost
      )
        throw new Error(t('실행 설정을 다시 확인하세요.', 'Review the run settings again.'))
      const key = uid()
      request.id = key
      syncSubmitting()
      try {
        await api.enqueue(key, id)
      } catch (error) {
        if (request.stopped || !(error instanceof TypeError)) throw error
        await api.enqueue(key, id)
      }
      if (request.id) {
        request.accepted = true
        syncSubmitting()
      }
      reload.current()
    } catch (error) {
      if (!request.stopped) toast(msg(error))
    } finally {
      if (request.stopped && request.id) await cancelSubmitted(canvas.id, request)
      else if (!request.accepted) release(canvas.id, request)
    }
  }
  async function action(run: string, verb: 'choose' | 'retry' | 'cancel', data: object = {}) {
    if (verb === 'cancel') {
      if (cancelling.current.has(run)) return
      cancelling.current.add(run)
    }
    try {
      await api.action(run, verb, data)
    } catch (error) {
      toast(msg(error))
    } finally {
      if (verb === 'cancel') cancelling.current.delete(run)
      reload.current()
    }
  }
  const canvasId = now().id
  const target = submitting.get(canvasId) ?? stopTargets.get(canvasId)
  const active =
    runs.find((r) => r.id === target && pending(r)) ?? runs.find((r) => r.canvas === canvasId && pending(r))
  const current = active ?? runs.find((r) => r.canvas === canvasId)
  const phase: Record<string, Phase> = {}
  for (const step of current?.steps ?? []) phase[step.id] = step.state === 'uncertain' ? 'failed' : step.state
  const choice = active?.steps.find((s) => s.state === 'choosing')
  const choosing = choice?.candidates ? { id: choice.id, ids: choice.candidates } : undefined
  return {
    runs,
    offline,
    action,
    prepare,
    submit,
    phase,
    choosing,
    busy: submitting.has(canvasId) || !!active,
    isBusy: (id: string) => submitting.has(id) || runs.some((r) => r.canvas === id && pending(r)),
    stop: () => {
      const request = submissions.current.get(canvasId)
      if (!request) {
        if (active) void stopRun(canvasId, active.id)
        return
      }
      if (request.stopped) return
      request.stopped = true
      if (!request.id) release(canvasId, request)
      else if (request.accepted || runs.some((run) => run.id === request.id))
        void cancelSubmitted(canvasId, request)
    },
    resume: (node: string, asset: string) => {
      const step = active?.steps.find((s) => s.id === node)
      if (active && step?.state === 'choosing' && step.candidates?.includes(asset))
        void action(active.id, 'choose', { node, asset })
    },
  }
}
