import { useCallback, useEffect, useRef, useState } from 'react'
import { api, byId, msg } from '../api'
import { t } from '../i18n'
import { example } from '../canvas/graph'
import type { Workspace, Asset, Canvas, Graph, Status } from '../../shared/model'

export async function load() {
  const [remote, status, assets] = await Promise.all([api.get(), api.status(), api.list()])
  let workspace = remote
  if (workspace === null) {
    const { canvas, refs } = await example()
    assets.push(...refs)
    workspace = { canvases: [canvas], active: canvas.id, templates: [] }
    await api.create(workspace)
  }
  return { workspace, status, assets: byId(assets) }
}
export type Initial = { workspace: Workspace; assets: Record<string, Asset>; status: Status }
export const active = (w: Workspace) => w.canvases.find((c) => c.id === w.active)!
export function useWorkspace(initial: Workspace) {
  const [value, setValue] = useState(initial)
  const latest = useRef(value)
  const [state, setSave] = useState<'saved' | 'saving' | 'failed'>('saved')
  const save = {
    saved: t('저장됨', 'Saved'),
    saving: t('저장 중', 'Saving'),
    failed: t('저장 실패 · 다시 시도', 'Save failed · Retry'),
  }[state]
  const dirty = useRef<Workspace | null>(null)
  const sending = useRef(false)
  const timer = useRef(0)
  const flush = useCallback(async () => {
    if (sending.current) return
    sending.current = true
    try {
      while (dirty.current) {
        const snapshot: Workspace = dirty.current
        await api.save(snapshot)
        if (snapshot === dirty.current) dirty.current = null
      }
      setSave('saved')
    } catch (e) {
      setSave('failed')
      console.error(msg(e))
    } finally {
      sending.current = false
    }
  }, [])
  const change = (w: Workspace, persist = true) => {
    latest.current = w
    setValue(w)
    if (!persist) return
    dirty.current = w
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
  return { value, latest, save, flush, change, edit, now, checkpoint, history, switchTo, undo, redo }
}
