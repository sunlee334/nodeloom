import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, byId, msg } from '../api'
import { t } from '../../shared/i18n'
import { applyChange, mergeFeed, type RunFeed } from '../../shared/runtime'
import { example } from '../canvas/graph'
import type { Workspace, Asset, Canvas, Graph, Status } from '../../shared/model'

export function referencedAssets(graphs: Graph[]) {
  const ids = new Set<string>()
  for (const graph of graphs) {
    for (const { data } of graph.nodes) {
      for (const id of [
        data.assetId,
        data.selected,
        data.pinnedInput,
        ...(data.batch ?? []),
        ...(data.history ?? []),
      ])
        if (id) ids.add(id)
    }
  }
  return [...ids]
}

export async function load() {
  let workspace = await api.get()
  const runtime = api.runtime()
  const ids = runtime && workspace ? referencedAssets([active(workspace)]) : []
  const pending: Status = {
    chatgpt: { models: [] },
    key: false,
    month: 0,
    costs: {},
    imageModel: '',
    textModel: '',
  }
  const [status, assets] = runtime
    ? [pending, ids.length ? await api.resolve(ids) : []]
    : await Promise.all([api.status(), api.list()])
  if (workspace === null) {
    const { canvas, refs } = await example()
    assets.push(...refs)
    workspace = { canvases: [canvas], active: canvas.id, templates: [], ...(runtime && { cursor: 0 }) }
    await api.create(workspace)
  }
  return { workspace, runtime, status, assets: byId(assets) }
}
export type Initial = {
  runtime: boolean
  workspace: Workspace
  assets: Record<string, Asset>
  status: Status
}
export const active = (w: Workspace) => w.canvases.find((c) => c.id === w.active)!
type SaveError = { kind: 'conflict' | 'invalid' | 'failed'; message: string }
export type SaveState = 'saved' | 'saving' | SaveError

export function downloadDraft(draft: Workspace) {
  const link = document.createElement('a')
  link.download = 'nodeloom-draft.json'
  link.href = URL.createObjectURL(new Blob([JSON.stringify(draft)], { type: 'application/json' }))
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function useWorkspace(initial: Workspace) {
  const [value, setValue] = useState(initial)
  const latest = useRef(value)
  const [state, setSave] = useState<SaveState>('saved')
  const saveError = typeof state === 'object' ? state : undefined
  const blocked = useRef<'conflict' | 'invalid'>(undefined)
  const save = {
    saved: t('저장됨', 'Saved'),
    saving: t('저장 중', 'Saving'),
    failed: t('저장 실패 · 다시 시도', 'Save failed · Retry'),
    conflict: t('저장 충돌', 'Save conflict'),
    invalid: t('저장 실패 · 수정 필요', 'Save failed · Edit required'),
  }[typeof state === 'string' ? state : state.kind]
  const dirty = useRef<Workspace | null>(null)
  const sending = useRef<Promise<boolean> | null>(null)
  const timer = useRef(0)
  const flush = useCallback((): Promise<boolean> => {
    if (blocked.current) return Promise.resolve(false)
    if (sending.current) return sending.current
    if (!dirty.current) return Promise.resolve(true)
    const send = async () => {
      try {
        while (dirty.current) {
          const snapshot: Workspace = dirty.current
          try {
            await api.save(snapshot)
          } catch (e) {
            const status = e instanceof ApiError ? e.status : undefined
            if (status === 409) blocked.current = 'conflict'
            if (status === 400 || status === 413) {
              if (dirty.current !== snapshot) continue
              blocked.current = 'invalid'
            }
            setSave({ kind: blocked.current ?? 'failed', message: msg(e) })
            return false
          }
          if (snapshot === dirty.current) dirty.current = null
        }
        setSave('saved')
        return true
      } finally {
        sending.current = null
      }
    }
    sending.current = send()
    return sending.current
  }, [])
  const receive = (feed: RunFeed) => {
    const next = mergeFeed(latest.current, feed)
    if (next === latest.current) return
    latest.current = next
    if (dirty.current && feed.changes.length) dirty.current = mergeFeed(dirty.current, feed)
    if (feed.changes.length) {
      for (const history of [undo, redo]) {
        history.current = history.current.map((canvas) =>
          feed.changes.reduce((c, patch) => applyChange(c, patch, next.gpt), canvas),
        )
      }
      setValue(next)
    }
  }
  const change = (w: Workspace, persist = true) => {
    latest.current = w
    setValue(w)
    if (!persist) return
    dirty.current = w
    if (blocked.current === 'conflict') return
    blocked.current = undefined
    setSave('saving')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 180)
  }
  useEffect(() => {
    const saveBeforeExit = (ev: BeforeUnloadEvent) => {
      if (dirty.current) {
        void flush()
        ev.preventDefault()
      }
    }
    window.addEventListener('beforeunload', saveBeforeExit)
    return () => window.removeEventListener('beforeunload', saveBeforeExit)
  }, [flush])
  const undo = useRef<Canvas[]>([]),
    redo = useRef<Canvas[]>([])
  const now = () => active(latest.current)
  const checkpoint = () => {
    undo.current = [...undo.current.slice(-49), now()]
    redo.current = []
  }
  const edit = (patch: Partial<Canvas> | Graph, record = true, persist = true) => {
    if (record) checkpoint()
    const w = latest.current
    change({ ...w, canvases: w.canvases.map((c) => (c.id === w.active ? { ...c, ...patch } : c)) }, persist)
  }
  const history = (isRedo: boolean) => {
    const from = isRedo ? redo : undo,
      to = isRedo ? undo : redo
    const previous = from.current.pop()
    if (!previous) return
    to.current.push(now())
    edit({ nodes: previous.nodes, edges: previous.edges }, false)
  }
  const switchTo = (id: string, add?: Canvas) => {
    undo.current = []
    redo.current = []
    const w = latest.current
    change({ ...w, active: id, canvases: add ? [...w.canvases, add] : w.canvases })
  }
  return {
    value,
    latest,
    save,
    saveState: state,
    saveError,
    flush,
    receive,
    change,
    edit,
    now,
    checkpoint,
    history,
    switchTo,
    undo,
    redo,
  }
}
