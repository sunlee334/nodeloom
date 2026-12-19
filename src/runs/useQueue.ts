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
export function useQueue(hooks: QueueHooks) {
  const { runtime, now, defaults, flush, toast } = hooks
  const [runs, setRuns] = useState<RunView[]>([])
  const [offline, setOffline] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const lock = useRef(false)
  const reload = useRef(() => {})
  const refresh = useEffectEvent(async (valid: () => boolean) => {
    const feed = await api.runs(hooks.cursor())
    if (!valid()) return
    if (feed.assets.length) hooks.addAssets(feed.assets)
    hooks.receive(feed)
    setRuns(feed.runs)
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
    if (lock.current) return
    lock.current = true
    setSubmitting(true)
    try {
      const [prepared, saved] = await Promise.all([plan ?? prepare(canvas, options), flush()])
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
      try {
        await api.enqueue(key, id)
      } catch (error) {
        if (!(error instanceof TypeError)) throw error
        await api.enqueue(key, id)
      }
      reload.current()
    } catch (error) {
      toast(msg(error))
    } finally {
      lock.current = false
      setSubmitting(false)
    }
  }
  async function action(run: string, verb: 'choose' | 'retry' | 'cancel', data: object = {}) {
    try {
      await api.action(run, verb, data)
    } catch (error) {
      toast(msg(error))
    } finally {
      reload.current()
    }
  }
  const current = runs.find((r) => r.canvas === now().id)
  const active = current && pending(current) ? current : undefined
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
    busy: submitting || !!active,
    stop: () => {
      if (active) void action(active.id, 'cancel')
    },
    resume: (asset: string) => {
      if (active && choice) void action(active.id, 'choose', { node: choice.id, asset })
    },
  }
}
