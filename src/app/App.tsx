import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MouseEvent as MouseEv } from 'react'
import {
  Background,
  ReactFlow,
  SelectionMode,
  useReactFlow,
  type XYPosition,
  type Edge,
  type OnNodesChange,
} from '@xyflow/react'
import {
  Play,
  Globe2,
  ChevronDown,
  Square,
  FolderOpen,
  Images,
  History,
  LibraryBig,
  ListChecks,
  Plus,
  Minus,
  Maximize,
  Undo2,
  Redo2,
  Workflow,
  FilePlus,
  Settings2,
  HelpCircle,
  CloudCheck,
  CloudAlert,
  Copy,
  Trash2,
  Ungroup,
  ImagePlus,
  Type,
  Frame,
  Layers3,
  MousePointer2,
  Clapperboard,
  Film,
  UserRoundPen,
  Hand,
} from 'lucide-react'
import { availableCanvasName, referencedAssets } from '../../shared/canvas'
import { language, setLanguage, t } from '../../shared/i18n'
import { BlockView } from '../canvas/blocks/Blocks'
import { BlockContext } from '../canvas/blocks/context'
import { api, byId, msg, uid, usd } from '../api'
import { uploadImages } from '../uploadImages'
import { invalidate, canLink } from '../../shared/graph/engine'
import { NodePalette, NodeToolbar, type AddPoint, type NodeMenu } from './NodePalette'
import {
  block,
  empty,
  arrange,
  wire,
  selection,
  group,
  subset,
  copyGraph,
  detach,
  unselect,
  example,
} from '../canvas/graph'
import type { Block, Asset, Kind, Graph, Data, Scope } from '../../shared/model'
import { patchBlock } from '../../shared/runtime'
import type { Identity } from '../character/graph'
import { useExecution } from '../runs/useExecution'
import { active, downloadDraft, type Initial, useWorkspace } from './workspace'
import { Dialog, Settings } from './Dialogs'
import { Canvases, SaveTemplate, type CanvasFileState } from './Canvases'
import { Director } from '../campaign/Director'
import { AdReview } from '../campaign/AdReview'
import { Library } from './Library'
import { Inspector } from './Inspector'
import { ImageViewer } from './ImageViewer'
import { RunQueue } from '../runs/RunQueue'
import { RunApproval } from '../runs/RunApproval'
import { pending } from '../runs/useQueue'
import { ResultStudio } from '../studio/ResultStudio'
import { restoreGraph } from '../studio/recipes'
import { mentionIds } from '../../shared/graph/mentions'
import { forkVersion, freeSpace } from '../studio/restore'
import type { RestoreRequest } from '../../shared/history'
const ReelsStudio = lazy(() => import('../reels/ReelsStudio'))
const CharacterStudio = lazy(() => import('../character/CharacterStudio'))
const ReferenceSheet = lazy(() => import('../character/ReferenceSheet'))
const nodeTypes = { block: BlockView }
const fitOptions = {
  padding: {
    x: '54px',
    top: '34px',
    get bottom(): `${number}px` {
      return innerWidth <= 840 ? '143px' : '96px'
    },
  },
  maxZoom: 1.18,
} as const
type Panel =
  | 'queue'
  | 'canvases'
  | 'library'
  | 'template'
  | 'help'
  | 'settings'
  | 'run'
  | 'results'
  | 'versions'
  | 'director'
  | 'characters'
  | 'reels'
  | 'characterSheet'
  | 'review'
type Popup = NodeMenu | { mode: 'actions'; id: string; at: XYPosition }
const title = (a: Asset) => a.name.replace(/\.[a-z0-9]+$/i, '')
const isCanvasFile = (file: File) => /\.nodeloom$/i.test(file.name)
const point = (event: MouseEvent | MouseEv | TouchEvent) => {
  const e = 'changedTouches' in event ? event.changedTouches[0] : event
  return { x: e.clientX, y: e.clientY }
}
export function App(initial: Initial) {
  const [locale, setLocale] = useState(language)
  const commands: Record<Scope, string> = {
    all: t('전체 실행', 'Run all'),
    node: t('이 노드만 실행', 'Run this node'),
    until: t('여기까지 실행', 'Run up to here'),
    from: t('여기서부터 실행', 'Run from here'),
    selected: t('선택 영역 실행', 'Run selection'),
  }

  const {
    value: w,
    latest,
    save,
    saveState,
    saveError,
    flush,
    receive,
    edit,
    change,
    now,
    checkpoint,
    history,
    switchTo,
    removeCanvas,
    saveCopy,
    undo,
    redo,
  } = useWorkspace(initial.workspace)
  const canvas = active(w),
    current = canvas.nodes.filter((n) => n.selected)
  const selected = selection(canvas)
  const [assets, setAssets] = useState(initial.assets)
  const replacements = useRef(new Map<string, symbol>())
  const flow = useReactFlow<Block>()
  const [zoom, setZoom] = useState(canvas.viewport?.zoom ?? 1),
    [pan, setPan] = useState(false)
  const [panel, setPanel] = useState<Panel>()
  const [identity, setIdentity] = useState<Identity>()
  const [target, setTarget] = useState<string>()
  const [photo, setPhoto] = useState<string>()
  const [inspector, setInspector] = useState<string>()
  const [popup, setPopup] = useState<Popup>()
  const [runMenu, setRunMenu] = useState(false)
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef(0)
  const [guide, setGuide] = useState<Partial<XYPosition>>({})
  const clipboard = useRef<Graph>(undefined)
  const dragCopy = useRef<Graph>(undefined)
  const [dropState, setDropState] = useState(false)
  const [fileState, setFileState] = useState<CanvasFileState>()
  const fileRequest = useRef<{ controller: AbortController; committing: boolean } | null>(null)
  const nodesById = useMemo(() => new Map(canvas.nodes.map((node) => [node.id, node])), [canvas.nodes])
  const focus = inspector ? nodesById.get(inspector) : undefined
  const focusMenu = popup?.mode === 'actions' && nodesById.get(popup.id)
  const asset = photo ? assets[photo] : undefined
  function toast(s: string) {
    clearTimeout(noticeTimer.current)
    setNotice(s)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 4500)
  }
  function close() {
    if (fileRequest.current?.committing) return
    fileRequest.current?.controller.abort()
    fileRequest.current = null
    setFileState(undefined)
    setPanel(undefined)
    setIdentity(undefined)
    setTarget(undefined)
    setPopup(undefined)
    setRunMenu(false)
  }
  function open(panel: Panel, id?: string) {
    close()
    setPhoto(undefined)
    setTarget(id)
    setPanel(panel)
  }
  function addAssets(list: Asset[]) {
    if (list.length) setAssets((a) => ({ ...a, ...byId(list) }))
  }
  useEffect(() => {
    if (!initial.runtime) return
    const missing = referencedAssets([canvas]).filter((id) => !assets[id])
    if (!missing.length) return
    let active = true
    api
      .resolve(missing)
      .then((items) => {
        if (active) setAssets((current) => ({ ...byId(items), ...current }))
      })
      .catch((error) => {
        if (active) toast(msg(error))
      })
    return () => {
      active = false
    }
  }, [canvas.nodes, initial.runtime])
  function center() {
    return flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
  }
  function fit() {
    requestAnimationFrame(() => requestAnimationFrame(() => flow.fitView({ ...fitOptions, duration: 270 })))
  }
  const {
    queue,
    phase,
    busy,
    choosing,
    proposal,
    status,
    ask,
    confirm,
    resume,
    stop,
    modified,
    refresh,
    historyKey,
  } = useExecution(initial.status, {
    receive,
    flush,
    runtime: initial.runtime,
    cursor: () => latest.current.cursor ?? 0,
    now,
    toast,
    patch,
    open,
    close,
    addAssets,
    defaults: () => latest.current.gpt,
  })
  function openSettings() {
    refresh()
    open('settings')
  }
  function commit(g: Graph) {
    modified()
    edit({ nodes: g.nodes, edges: g.edges })
  }
  function patch(id: string, part: Partial<Data>, execution = false) {
    const scene = now()
    const node = scene.nodes.find((n) => n.id === id)
    if (!node) return
    if (node.data.omitLabel && ('role' in part || 'title' in part)) part = { ...part, omitLabel: false }
    const setting = Object.keys(part).some((k) => !['collapsed', 'selected', 'mode'].includes(k))
    if (part.mode === 'select' && node.data.mode !== 'select') part = { ...part, selected: undefined }
    let g: Graph = {
      nodes: scene.nodes.map((n) => (n.id === id ? patchBlock(n, part) : n)),
      edges: scene.edges,
    }
    if (!execution && (setting || part.selected || part.mode)) {
      modified()
      if (node.data.kind !== 'note')
        g = invalidate(g, setting ? [id] : g.edges.filter((e) => e.source === id).map((e) => e.target))
    }
    edit(g, !execution)
  }
  function link(source: string, target: string) {
    const g = now()
    if (!canLink(g, source, target)) {
      toast(
        t(
          '이 연결은 사용할 수 없습니다. 포트와 순환 연결을 확인하세요.',
          'Check the port types and make sure the connection does not create a loop.',
        ),
      )
      return
    }
    commit(
      invalidate(
        {
          ...g,
          edges: [
            ...g.edges,
            wire(
              g.nodes.find((n) => n.id === source)!,
              target,
            ),
          ],
        },
        [target],
      ),
    )
  }
  function unlink(id: string) {
    const g = now(),
      e = g.edges.find((e) => e.id === id)
    if (e) commit(invalidate({ ...g, edges: g.edges.filter((e) => e.id !== id) }, [e.target]))
  }
  function moveLink(id: string, dir: number) {
    const g = now(),
      edges = [...g.edges],
      idx = edges.findIndex((e) => e.id === id)
    const links = edges.filter((e) => e.target === edges[idx].target)
    const other = edges.indexOf(links[links.indexOf(edges[idx]) + dir])
    if (other >= 0) {
      const key = edges[idx].target
      ;[edges[idx], edges[other]] = [edges[other], edges[idx]]
      commit(invalidate({ ...g, edges }, [key]))
    }
  }
  function remove(ids: string[]) {
    const g = now(),
      toRemove = new Set(ids)
    const edges = g.edges.filter((e) => !toRemove.has(e.source) && !toRemove.has(e.target) && !e.selected)
    const nodes = g.nodes
      .filter((n) => !toRemove.has(n.id))
      .map((n) => (n.parentId && toRemove.has(n.parentId) ? detach(n, g) : n))
    commit(
      invalidate(
        { nodes, edges },
        g.edges.filter((e) => !edges.includes(e)).map((e) => e.target),
      ),
    )
    close()
  }
  function paste(chunk: Graph, offset: XYPosition = { x: 42, y: 48 }) {
    const g = now(),
      copy = copyGraph(chunk, offset)
    commit({
      nodes: [...g.nodes.map(unselect), ...copy.nodes],
      edges: [...g.edges.map((e) => ({ ...e, selected: false })), ...copy.edges],
    })
    close()
  }
  function duplicate() {
    paste(subset(now(), selection(now())))
  }
  function insertWorkflow(graph: Graph) {
    setInspector(undefined)
    paste(graph, freeSpace(now(), graph))
    fit()
  }
  function newBlock(kind: Kind, pos?: XYPosition, source?: string, dest?: string) {
    insertBlock(kind, pos, source, dest)
    close()
  }
  function insertBlock(
    kind: Kind,
    pos?: XYPosition,
    source?: string,
    dest?: string,
    partial: Partial<Data> = {},
  ) {
    const g = now()
    if (kind === 'group') {
      const grouped = group(g)
      if (grouped) return commit(grouped)
    }
    const origin = pos ?? center()
    const added = block(kind, origin.x - (pos ? 0 : 125), origin.y - (pos ? 0 : 110), partial)
    if (kind === 'group') added.style = { width: 440, height: 380 }
    added.selected = true
    while (
      g.nodes.some(
        (n) =>
          Math.abs(n.position.x - added.position.x) < 36 && Math.abs(n.position.y - added.position.y) < 36,
      )
    ) {
      added.position.x += 48
      added.position.y += 48
    }
    const next = { nodes: [...g.nodes.map(unselect), added], edges: [...g.edges] }
    if (source)
      next.edges.push(
        wire(
          g.nodes.find((n) => n.id === source)!,
          added.id,
        ),
      )
    if (dest) next.edges.push(wire(added, dest))
    commit(dest ? invalidate(next, [dest]) : next)
    if (pos)
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const p = flow.flowToScreenPosition(added.position)
          const box = flow.getNode(added.id)?.measured
          if (
            p.x + (box?.width ?? 300) * zoom > innerWidth ||
            p.y + (box?.height ?? 320) * zoom > innerHeight - 90 ||
            p.x < 0 ||
            p.y < 60
          )
            fit()
        }),
      )
  }
  function extractPrompt(id: string) {
    const g = now(),
      n = g.nodes.find((a) => a.id === id)!
    const { text, literalMentions, shotProductId, ...rest } = n.data
    const prompt = block('prompt', n.position.x - 360, n.position.y + 135, {
      text,
      literalMentions,
      shotProductId,
    })
    const references = new Set(mentionIds(prompt.data))
    const edges = g.edges.map((e) =>
      e.target === id && references.has(e.source) ? { ...e, target: prompt.id } : e,
    )
    edges.push(wire(prompt, id))
    commit(
      invalidate(
        {
          nodes: [...g.nodes.map((a) => (a === n ? { ...n, data: { ...rest, text: '' } } : a)), prompt],
          edges,
        },
        [id],
      ),
    )
    fit()
  }
  function addImage(a: Asset, dest?: string, pos?: XYPosition) {
    if (insertImage(a, dest, pos)) close()
  }
  function insertImage(a: Asset, dest?: string, pos?: XYPosition) {
    const g = now(),
      to = g.nodes.find((n) => n.id === dest)
    if (dest && !to) return false
    if (to?.data.kind === 'image') {
      replacements.current.delete(g.id + '\0' + to.id)
      patch(to.id, { assetId: a.id, title: title(a), ...(a.id !== to.data.assetId && { product: undefined }) })
      return true
    }
    if (to)
      pos = {
        x: to.position.x - 340,
        y: to.position.y + 285 * g.edges.filter((e) => e.target === dest).length,
      }
    insertBlock('image', pos, undefined, dest, { assetId: a.id, title: title(a) })
    return true
  }
  async function files(list: File[], dest?: string, pos?: XYPosition) {
    if (!list.length) return
    const start = pos ?? center(),
      original = now().id
    const key = dest && now().nodes.some((n) => n.id === dest && n.data.kind === 'image')
      ? original + '\0' + dest
      : undefined
    const token = Symbol()
    const ownsTarget = () => !key || replacements.current.get(key) === token
    if (key) replacements.current.set(key, token)
    close()
    try {
      let inserted = false
      const error = await uploadImages(list, (item, i) => {
        addAssets([item])
        if (now().id !== original || !ownsTarget()) return
        const at =
          pos || list.length > 1
            ? { x: start.x + 280 * (i % 3), y: start.y + 360 * Math.floor(i / 3) }
            : undefined
        if (insertImage(item, dest, at)) inserted = true
      })
      if (inserted && list.length > 1 && now().id === original) fit()
      if (error && ownsTarget()) toast(error)
    } catch (e) {
      if (ownsTarget()) toast(msg(e))
    } finally {
      if (key && ownsTarget()) replacements.current.delete(key)
    }
  }
  function pop(menu: Popup) {
    close()
    setPopup(menu)
  }
  function resetEditor() {
    modified()
    close()
    setInspector(undefined)
    setZoom(now().viewport?.zoom ?? 1)
  }
  function selectCanvas(id: string, add?: typeof canvas) {
    if (fileRequest.current?.committing) return
    switchTo(id, add)
    resetEditor()
  }
  async function transferCanvas(file?: File) {
    if (fileRequest.current) return
    if (file && !isCanvasFile(file)) {
      setFileState({ error: t('.nodeloom 파일을 선택하세요.', 'Choose a .nodeloom file.') })
      return
    }
    if (file && busy && !initial.runtime) {
      setFileState({
        error: t('실행이 끝난 뒤 파일을 열어 주세요.', 'Wait for the run to finish before opening a file.'),
      })
      return
    }
    const source = now()
    const request = { controller: new AbortController(), committing: false }
    const { signal } = request.controller
    fileRequest.current = request
    setFileState(file ? 'opening' : 'downloading')
    try {
      if (!file) {
        await api.downloadCanvas({ ...source, viewport: flow.getViewport() }, signal)
        if (!signal.aborted) setFileState(undefined)
        return
      }
      const imported = await api.prepareCanvas(file, signal)
      try {
        const assets = await saveCopy(imported, signal, () => {
          if (now().id !== source.id)
            throw new Error(t('캔버스가 변경되었습니다.', 'The active canvas changed.'))
          request.committing = true
          setFileState('saving')
        })
        request.committing = false
        addAssets(assets)
        resetEditor()
      } catch (e) {
        request.committing = false
        void api.discardCanvas(imported.id).catch(() => {})
        throw e
      }
    } catch (e) {
      if (signal.aborted) return
      const error =
        e instanceof TypeError
          ? t('로컬 서버에 연결할 수 없습니다.', 'Could not reach the local server.')
          : msg(e)
      setFileState({ error })
    } finally {
      if (fileRequest.current === request) fileRequest.current = null
    }
  }
  function restore(request: RestoreRequest) {
    if (busy || now().id !== canvas.id)
      throw new Error(
        t('현재 캔버스를 확인한 뒤 다시 열어 주세요.', 'Check the current canvas and try again.'),
      )
    const { canvases } = latest.current
    if (request.kind === 'version') {
      const { canvas: source, version } = request
      if (source.id !== version.canvasId)
        throw new Error(
          t('저장된 캔버스 버전을 확인할 수 없습니다.', 'Could not verify this canvas version.'),
        )
      const name = availableCanvasName(canvases, version.name + t(' · 분기', ' · Branch'))
      const branch = forkVersion(source, version.id, name)
      selectCanvas(branch.id, branch)
      toast(t('저장한 버전을 새 캔버스로 열었습니다.', 'Opened the saved version in a new canvas.'))
      return
    }
    const { recipe, assetId, destination, kind } = request
    const source = canvases.find((c) => c.id === recipe.job.canvas)
    if (kind === 'path' && !request.snapshot)
      throw new Error(
        t(
          '관련 노드 기록이 없습니다. 설정만 복원해 주세요.',
          'The original nodes are unavailable. Restore settings only.',
        ),
      )
    if (request.latest && !source)
      throw new Error(
        t(
          '원본 캔버스가 없어 최신 입력을 사용할 수 없습니다.',
          'The original canvas is missing. Its latest inputs are unavailable.',
        ),
      )
    const graph = restoreGraph(
      recipe,
      assetId,
      kind === 'path' ? request.snapshot : undefined,
      request.latest ? source : undefined,
    )
    const missing = graph.nodes.some(({ data }) => {
      const chosen = data.assetId ?? data.selected
      return chosen && !assets[chosen]
    })
    if (missing || (!request.latest && recipe.job.images.some((id) => !assets[id])))
      throw new Error(
        t(
          '복원에 필요한 이미지가 없습니다. 라이브러리를 확인해 주세요.',
          'An image is missing. Check your library before restoring.',
        ),
      )
    if (destination === 'new') {
      const name = availableCanvasName(canvases, title(assets[assetId]) + t(' · 복원', ' · Restored'))
      const project = recipe.project ?? request.snapshot?.project ?? source?.project ?? ''
      const branch = { ...empty(project, name), ...copyGraph(graph) }
      selectCanvas(branch.id, branch)
      toast(t('새 캔버스에 복원했습니다.', 'Restored to a new canvas.'))
    } else {
      setInspector(undefined)
      paste(graph, freeSpace(now(), graph))
      fit()
      toast(
        t(
          '노드 ' + graph.nodes.length + '개를 추가했습니다. ⌘Z로 한 번에 취소할 수 있습니다.',
          `Added ${graph.nodes.length} ${graph.nodes.length === 1 ? 'node' : 'nodes'}. Press ⌘Z to undo.`,
        ),
      )
    }
  }
  const onNodesChange: OnNodesChange<Block> = (changes) => {
    const scene = now()
    const pos = changes.getByType('position')
    if (pos.length === 1 && pos[0].dragging && pos[0].position) {
      const drag = pos[0],
        next = { ...drag.position! },
        guide: Partial<XYPosition> = {}
      const moving = scene.nodes.find((n) => n.id === drag.id)
      for (const axis of ['x', 'y'] as const) {
        const anchor = scene.nodes.find(
          (n) =>
            n.id !== drag.id &&
            n.parentId === moving?.parentId &&
            Math.abs(next[axis] - n.position[axis]) < 6 / zoom,
        )
        if (anchor) {
          next[axis] = anchor.position[axis]
          if (!anchor.parentId) guide[axis] = flow.flowToScreenPosition(next)[axis]
        }
      }
      drag.position = next
      setGuide(guide)
    } else if (pos.length) setGuide({})
    edit({ nodes: changes.applyTo(scene.nodes) }, false, pos.length > 0)
  }
  async function autoLayout() {
    const before = now()
    const arranged = await arrange(before)
    if (now().id === before.id && now().nodes === before.nodes) {
      commit(arranged)
      fit()
    }
  }
  function onKey(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return
    if (e.key === 'Escape') {
      if (photo) setPhoto(undefined)
      else {
        close()
        setInspector(undefined)
      }
      return
    }
    if (panel || photo || popup || runMenu) return
    const text = (e.target as Element)?.closest('input,textarea,select,[contenteditable]')
    const cmd = e.metaKey || e.ctrlKey
    if (cmd && e.key === 'Enter') {
      e.preventDefault()
      ask('selected')
      return
    }
    if (text) return
    if (cmd && (e.key.toLowerCase() === 'k' || e.code === 'KeyK')) {
      e.preventDefault()
      pop({ mode: 'find' })
      return
    }
    if (cmd) {
      switch (e.key.toLowerCase()) {
        case 'z':
          modified()
          history(e.shiftKey)
          break
        case 'c':
          if (!selected.length || window.getSelection()?.isCollapsed === false) return
          clipboard.current = subset(canvas, selected)
          break
        case 'v':
          return
        case 'd':
          if (selected.length) duplicate()
          break
        case 'g':
          newBlock('group')
          break
        case 's':
          void flush()
          break
        default:
          return
      }
      e.preventDefault()
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (current.length || canvas.edges.some((e) => e.selected)) {
        e.preventDefault()
        remove(current.map((n) => n.id))
      }
    } else if (!e.altKey && (e.key === 'a' || e.code === 'KeyA')) {
      e.preventDefault()
      pop({ mode: 'add' })
    } else if (e.key === 'f') fit()
  }
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (panel || photo || (e.target as Element)?.closest('input,textarea,[contenteditable]')) return
      const list = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'))
      if (list.length) void files(list)
      else if (clipboard.current) paste(clipboard.current)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('paste', onPaste)
    }
  })
  function chooseKind(kind: Kind, at?: AddPoint) {
    if (!at) return newBlock(kind)
    const offer = flow.screenToFlowPosition(at)
    newBlock(kind, { x: offer.x - (at.target ? 300 : 0), y: offer.y - 55 }, at.source, at.target)
  }
  function findNode(id: string) {
    close()
    setInspector(undefined)
    const padding =
      current.length || choosing ? { ...fitOptions.padding, top: '74px' as const } : fitOptions.padding
    void flow.fitView({ ...fitOptions, padding, nodes: [{ id }], duration: 270 })
  }
  function nodeActions(ids: string[]) {
    return (['node', 'until', 'from', 'selected', 'all'] as const).map((s) => (
      <button key={s} disabled={(s !== 'all' && !ids.length) || busy} onClick={() => ask(s, ids)}>
        <Play />
        {commands[s]}
      </button>
    ))
  }
  const feedback = notice && (
    <div className="toast" role="status" onClick={() => setNotice('')}>
      {notice}
    </div>
  )
  return (
    <div className="app">
      <header className="topbar">
        <button
          className="brand"
          onClick={() => open('canvases')}
          aria-label={t('캔버스 열기', 'Open canvases')}
        >
          <img alt="" src="/mark.svg" />
          <span>Nodeloom</span>
        </button>
        <div className="divider" />
        <button
          className="crumb"
          onClick={() => open('canvases')}
          title={canvas.name + ' · ' + t('캔버스 관리', 'Manage canvases')}
        >
          <FolderOpen />
          <strong>{canvas.name}</strong>
          <ChevronDown />
        </button>
        <button
          className="saved"
          onClick={() => void flush()}
          title={save}
          aria-label={save}
          disabled={saveError && saveError.kind !== 'failed'}
        >
          {saveError ? <CloudAlert /> : <CloudCheck />}
          <span>{save}</span>
        </button>
        <div className="push" />
        {initial.runtime && (
          <button
            className="queue-toggle"
            onClick={() => open('queue')}
            title={t('실행 대기열', 'Run queue')}
            aria-label={t('실행 대기열', 'Run queue')}
          >
            <ListChecks />
            {queue.offline || queue.runs.some((r) => r.state === 'uncertain' || r.state === 'failed') ? (
              <b>!</b>
            ) : (
              queue.runs.some(pending) && <b>{queue.runs.filter(pending).length}</b>
            )}
          </button>
        )}
        <label className="language-picker" title={t('인터페이스 언어', 'Interface language')}>
          <Globe2 size={16} aria-hidden="true" />
          <span>{t('한국어', 'English')}</span>
          <ChevronDown size={13} aria-hidden="true" />
          <select
            value={locale}
            aria-label={t('인터페이스 언어', 'Interface language')}
            onChange={(event) => {
              const next = event.target.value === 'en' ? 'en' : 'ko'
              setLanguage(next)
              setLocale(next)
              setNotice('')
            }}
          >
            <option lang="ko" value="ko">
              한국어
            </option>
            <option lang="en" value="en">
              English
            </option>
          </select>
        </label>
        {status.chatgpt ? (
          <button
            className="gpt-trigger"
            onClick={openSettings}
            title={t('ChatGPT 모델과 추론 강도 설정', 'Choose ChatGPT models and reasoning effort')}
            aria-label={t('ChatGPT 설정', 'ChatGPT settings')}
            aria-haspopup="dialog"
          >
            <span
              className="gpt-connection"
              data-connected={!!status.chatgpt.models.length && !status.chatgpt.error}
            >
              ChatGPT
            </span>
            <Settings2 />
          </button>
        ) : (
          <>
            <button
              className="usage"
              onClick={openSettings}
              title={t('설정 및 사용량', 'Settings and usage')}
            >
              {t('현재 캔버스', 'This canvas')} <b>{usd(status.costs[canvas.id] ?? 0)}</b>
              <span aria-hidden="true">·</span>
              {t('이번 달', 'This month')} <b>{usd(status.month)}</b>
            </button>
            <button
              className="icon gear"
              onClick={openSettings}
              aria-label={t('설정 및 사용량', 'Settings and usage')}
            >
              <Settings2 />
            </button>
          </>
        )}
        <div className="divider" />
        <button
          className="library-btn"
          onClick={() => open('library')}
          title={t('이미지 라이브러리', 'Image library')}
          aria-label={t('라이브러리', 'Library')}
        >
          <LibraryBig />
          <span>{t('라이브러리', 'Library')}</span>
        </button>
        <button
          className="character-btn"
          onClick={() => open('characters')}
          title={t('캐릭터 스튜디오 · 인물 생성, 변경, 가이드', 'Character studio · Create, change and build guides')}
          aria-label={t('캐릭터 스튜디오', 'Character studio')}
          aria-haspopup="dialog"
        >
          <UserRoundPen />
          <span>{t('캐릭터', 'Characters')}</span>
        </button>
        <button
          className="reels-btn"
          onClick={() => open('reels')}
          title={t('릴스 스튜디오', 'Reels studio')}
          aria-label={t('릴스 스튜디오', 'Reels studio')}
          aria-haspopup="dialog"
        >
          <Film />
          <span>{t('릴스', 'Reels')}</span>
        </button>
        <button
          className="studio-btn"
          disabled={busy}
          onClick={() => open('results')}
          title="Result Studio"
          aria-label="Result Studio"
        >
          <Images />
          <span>Result Studio</span>
        </button>
        {busy ? (
          <button className="stop" onClick={stop}>
            <Square fill="currentColor" />
            {t('실행 중단', 'Stop')}
          </button>
        ) : (
          <div className="run-btn">
            <button onClick={() => ask('all')}>
              <Play fill="currentColor" />
              {t('전체 실행', 'Run all')}
            </button>
            <button
              title={t('실행 범위 선택', 'Choose run scope')}
              aria-label={t('실행 범위 선택', 'Choose run scope')}
              onClick={() => setRunMenu(!runMenu)}
            >
              <ChevronDown />
            </button>
          </div>
        )}
      </header>
      {saveError && (
        <div className="save-error" role="alert">
          <span>{saveError.message}</span>
          <button onClick={() => downloadDraft(latest.current)}>
            {t('편집본 다운로드', 'Download draft')}
          </button>
        </div>
      )}
      <main
        className="editor"
        onWheelCapture={(event) => {
          // Discrete mouse wheels usually report lines or multiples of 40/100 pixels.
          // Leave pinch and continuous two-axis gestures to React Flow.
          const { ctrlKey, deltaMode, deltaX, deltaY, clientX, clientY } = event
          const target = event.target as Element
          if (
            ctrlKey ||
            deltaX ||
            !deltaY ||
            !target.closest('.react-flow') ||
            target.closest('.nowheel, input, textarea, select, [contenteditable]')
          )
            return
          if (!deltaMode && deltaY % 40 !== 0 && deltaY % 100 !== 0) return
          event.stopPropagation()
          const pointer = flow.screenToFlowPosition({ x: clientX, y: clientY })
          const vp = flow.getViewport()
          const next = Math.max(0.1, Math.min(2.5, vp.zoom * 1.15 ** -Math.sign(deltaY)))
          void flow.setViewport({
            x: vp.x + pointer.x * (vp.zoom - next),
            y: vp.y + pointer.y * (vp.zoom - next),
            zoom: next,
          })
        }}
        onDragOver={(e) => {
          e.preventDefault()
          if (e.dataTransfer.types.includes('Files')) setDropState(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropState(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDropState(false)
          const dropped = Array.from(e.dataTransfer.files)
          if (dropped.some(isCanvasFile)) {
            if (dropped.length !== 1) {
              toast(t('.nodeloom 파일은 하나씩 따로 놓으세요.', 'Drop a single .nodeloom file on its own.'))
              return
            }
            open('canvases')
            void transferCanvas(dropped[0])
            return
          }
          const id = e.dataTransfer.getData('application/nodeloom-asset')
          const pos = flow.screenToFlowPosition(point(e))
          const hovered =
            (e.target as Element).closest('.react-flow__node:has(.nl-image)')?.getAttribute('data-id') ??
            undefined
          if (assets[id]) addImage(assets[id], hovered, pos)
          else void files(dropped, dropped.length === 1 ? hovered : undefined, pos)
        }}
        onDoubleClick={(e) => {
          if ((e.target as Element).classList.contains('react-flow__pane')) pop({ mode: 'add', at: point(e) })
        }}
      >
        <BlockContext.Provider
          value={{
            graph: canvas,
            nodesById,
            assets,
            phase,
            status,
            defaults: w.gpt,
            patch,
            previewChoice: (id, previewAssetId) => {
              const nodes = now().nodes.map((n) => (n.id === id ? { ...n, previewAssetId } : n))
              edit({ nodes }, false)
            },
            run: (id, force) => ask('node', [id], force),
            link,
            inspect: (id) => setInspector(inspector === id ? undefined : id),
            library: (id) => open('library', id),
            upload: (id, f) => void files([f], id),
            preview: setPhoto,
            studio: (id) => open('results', id),
            extract: (id, from) => {
              const n = now().nodes.find((n) => n.id === from)!
              addImage(assets[id], undefined, { x: n.position.x + 440, y: n.position.y })
            },
            reviewTraits: (id) => open('characters', id),
            characterSheet: (id) => open('characterSheet', id),
            extractPrompt,
            resume,
            busy,
          }}
        >
          <ReactFlow<Block, Edge>
            key={canvas.id}
            nodeTypes={nodeTypes}
            nodes={canvas.nodes}
            edges={canvas.edges}
            onNodesChange={onNodesChange}
            onEdgesChange={(c) => edit({ edges: c.applyTo(now().edges) }, false, false)}
            onNodeDragStart={(e, n, ns) => {
              checkpoint()
              dragCopy.current = e.altKey ? subset(now(), ns.length ? ns : [n]) : undefined
            }}
            onNodeDragStop={() => {
              setGuide({})
              if (dragCopy.current) {
                const g = now(),
                  cloned = copyGraph(dragCopy.current)
                edit(
                  {
                    nodes: [...g.nodes, ...cloned.nodes.map(unselect)],
                    edges: [...g.edges, ...cloned.edges],
                  },
                  false,
                )
                dragCopy.current = undefined
              }
            }}
            onConnect={(c) => link(c.source, c.target)}
            isValidConnection={(c) => canLink(now(), c.source, c.target)}
            onConnectEnd={(e, s) => {
              if (
                !s.isValid &&
                s.fromNode &&
                !s.toNode &&
                (e.target as Element)?.closest('.react-flow__pane')
              ) {
                pop({
                  mode: 'add',
                  at: { ...point(e), [s.fromHandle?.type === 'target' ? 'target' : 'source']: s.fromNode.id },
                })
              }
            }}
            onPaneClick={() => {
              close()
              setInspector(undefined)
            }}
            onPaneContextMenu={(e) => {
              e.preventDefault()
              pop({ mode: 'add', at: point(e) })
            }}
            onNodeContextMenu={(e, n) => {
              e.preventDefault()
              pop({ mode: 'actions', at: point(e), id: n.id })
            }}
            onEdgeDoubleClick={(_, e) => unlink(e.id)}
            onMove={(_, vp) => setZoom(vp.zoom)}
            onMoveEnd={(_, vp) => {
              if (now().id === canvas.id) edit({ viewport: vp }, false)
            }}
            fitView={!canvas.viewport}
            fitViewOptions={fitOptions}
            defaultViewport={canvas.viewport}
            nodeDragThreshold={3}
            minZoom={0.1}
            maxZoom={2.5}
            panOnDrag={pan ? true : [1]}
            panOnScroll
            selectionOnDrag={!pan}
            selectionMode={SelectionMode.Partial}
            zoomOnDoubleClick={false}
            deleteKeyCode={null}
            onInit={(rf) => setZoom(rf.getZoom())}
          >
            <Background gap={22} size={1.25} color="#35353b" />
          </ReactFlow>
        </BlockContext.Provider>
        {guide.x != null && <i className="guide v" style={{ left: guide.x }} />}
        {guide.y != null && <i className="guide h" style={{ top: guide.y }} />}
        {!canvas.nodes.length && (
          <div className="blank">
            <Workflow />
            <h2>{t('첫 노드를 추가하세요', 'Add your first node')}</h2>
            <p>
              {t(
                '빈 공간을 더블클릭하거나 이미지를 끌어 놓으세요.',
                'Double-click the canvas or drop an image here.',
              )}
            </p>
            <div className="start-actions">
              <button className="solid" onClick={() => newBlock('image')}>
                <ImagePlus />
                {t('이미지 추가', 'Add image')}
              </button>
              <button onClick={() => newBlock('prompt')}>
                <Type />
                {t('프롬프트 작성', 'Write a prompt')}
              </button>
              <button onClick={() => open('library')}>
                <LibraryBig />
                {t('라이브러리에서 선택', 'Choose from library')}
              </button>
              <button onClick={() => open('director')}>
                <Clapperboard />
                {t('광고 디렉터', 'Ad director')}
              </button>
              <button onClick={() => open('characters')}>
                <UserRoundPen />
                {t('인물 생성 · 변경', 'Create or change a character')}
              </button>
            </div>
          </div>
        )}
        {dropState && (
          <div className="drop">
            {t('이미지 또는 .nodeloom 파일을 놓으세요', 'Drop images or a .nodeloom file here')}
          </div>
        )}
      </main>
      <div className="canvas-tools">
        <div className="dock tools-left">
          <button
            title={t('선택 도구', 'Select')}
            className={!pan ? 'current' : ''}
            aria-pressed={!pan}
            onClick={() => setPan(false)}
          >
            <MousePointer2 />
          </button>
          <button
            title={t('이동 도구', 'Pan')}
            className={pan ? 'current' : ''}
            aria-pressed={pan}
            onClick={() => setPan(true)}
          >
            <Hand />
          </button>
          <span className="divider" />
          <button
            title={t('실행 취소', 'Undo')}
            disabled={!undo.current.length || busy}
            onClick={() => history(false)}
          >
            <Undo2 />
          </button>
          <button
            title={t('다시 실행', 'Redo')}
            disabled={!redo.current.length || busy}
            onClick={() => history(true)}
          >
            <Redo2 />
          </button>
        </div>
        <NodeToolbar
          empty={!canvas.nodes.length}
          open={pop}
          add={newBlock}
          arrange={autoLayout}
          saveTemplate={() => open('template')}
        />
        <div className="dock tools-right">
          <button title={t('축소', 'Zoom out')} onClick={() => flow.zoomOut()}>
            <Minus />
          </button>
          <button className="percent" title={t('100%로 보기', 'Actual size')} onClick={() => flow.zoomTo(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button title={t('확대', 'Zoom in')} onClick={() => flow.zoomIn()}>
            <Plus />
          </button>
          <span className="divider" />
          <button title={t('화면 맞춤', 'Fit to view')} onClick={fit}>
            <Maximize />
          </button>
          <button title={t('단축키', 'Keyboard shortcuts')} onClick={() => open('help')}>
            <HelpCircle />
          </button>
        </div>
      </div>
      {current.length > 0 && !busy && !panel && !inspector && (
        <div className="dock selection">
          <button title={t('선택 영역 실행', 'Run selection')} onClick={() => ask('selected')}>
            <Play />
          </button>
          <button title={t('선택 복제', 'Duplicate selection')} onClick={duplicate}>
            <Copy />
          </button>
          <button title={t('그룹화', 'Group')} onClick={() => newBlock('group')}>
            <Frame />
          </button>
          {current.length === 1 && current[0].data.kind === 'group' && (
            <button title={t('그룹 해제', 'Ungroup')} onClick={() => remove([current[0].id])}>
              <Ungroup />
            </button>
          )}
          <button title={t('삭제', 'Delete')} onClick={() => remove(current.map((n) => n.id))}>
            <Trash2 />
          </button>
        </div>
      )}
      {choosing && (
        <div className="dock selection choose">
          {t('다음 단계에 사용할 이미지를 선택하세요', 'Choose an image to continue')}
          {choosing.ids.map((id, i) => (
            <button
              key={i}
              onClick={() => resume(choosing.id, id)}
              title={t(i + 1 + '번으로 계속', 'Continue with image ' + (i + 1))}
            >
              <img
                width="34"
                height="34"
                src={assets[id]?.thumb ?? '/api/assets/' + encodeURIComponent(id) + '/thumb'}
                alt={String(i + 1)}
              />
            </button>
          ))}
        </div>
      )}
      {focus && (
        <Inspector
          key={JSON.stringify([canvas.id, focus.id])}
          canvas={canvas}
          node={focus}
          historyKey={historyKey(canvas.id, focus.id)}
          assets={assets}
          preview={setPhoto}
          toast={toast}
          close={() => setInspector(undefined)}
          move={moveLink}
          unlink={unlink}
        />
      )}
      {(runMenu || popup?.mode === 'actions') && (
        <div
          className="backdrop"
          onMouseDown={close}
          onContextMenu={(e) => {
            e.preventDefault()
            close()
          }}
        />
      )}
      {runMenu && (
        <div className="pop runs">
          {nodeActions(current.map((n) => n.id))}
          <hr />
          <button disabled={busy} onClick={() => open('versions')}>
            <History />
            {t('캔버스 버전', 'Canvas versions')}
          </button>
          <button onClick={() => open('template')}>
            <Layers3 />
            {t('템플릿 저장', 'Save template')}
          </button>
          <button onClick={() => open('canvases')}>
            <FilePlus />
            {t('캔버스 관리', 'Manage canvases')}
          </button>
        </div>
      )}
      {popup && popup.mode !== 'actions' && (
        <NodePalette graph={canvas} menu={popup} add={chooseKind} find={findNode} close={close} />
      )}
      {popup?.mode === 'actions' && focusMenu && (
        <div
          className="pop"
          style={{
            left: Math.max(8, Math.min(popup.at.x - 10, innerWidth - 272)),
            top: Math.max(8, Math.min(popup.at.y - 15, innerHeight - 360)),
          }}
        >
          {nodeActions([focusMenu.id])}
          <hr />
          <button onClick={() => paste(subset(canvas, [focusMenu]))}>
            <Copy />
            {t('복제', 'Duplicate')}
          </button>
          <button onClick={() => remove([focusMenu.id])}>
            <Trash2 />
            {t('삭제', 'Delete')}
          </button>
        </div>
      )}
      {panel === 'characterSheet' && target && (
        <Dialog title={t('인물 가이드 비교표', 'Character contact sheet')} wide close={close} feedback={feedback}>
          <Suspense fallback={<p role="status">{t('비교표를 여는 중…', 'Opening contact sheet…')}</p>}>
            <ReferenceSheet
              canvas={canvas}
              target={target}
              phase={phase}
              reuse={(selection) => {
                open('characters')
                setIdentity(selection)
              }}
            />
          </Suspense>
        </Dialog>
      )}
      {panel === 'reels' && (
        <Suspense
          fallback={
            <div className="toast" role="status">
              {t('릴스 스튜디오를 여는 중…', 'Opening Reels studio…')}
            </div>
          }
        >
          <ReelsStudio
            canvas={canvas}
            profiles={w.profiles ?? []}
            assets={assets}
            paged={initial.runtime}
            addAssets={addAssets}
            close={close}
            feedback={feedback}
          />
        </Suspense>
      )}
      {panel === 'characters' && (
        <Suspense
          fallback={
            <div className="toast" role="status">
              {t('캐릭터 스튜디오를 여는 중…', 'Opening Character studio…')}
            </div>
          }
        >
          <CharacterStudio
            identity={identity}
            target={target}
            key={canvas.id}
            canvas={canvas}
            profiles={w.profiles ?? []}
            assets={assets}
            paged={initial.runtime}
            addAssets={addAssets}
            saveState={saveState}
            saveProfiles={(profiles) => change({ ...latest.current, profiles })}
            insert={insertWorkflow}
            close={close}
            feedback={feedback}
          />
        </Suspense>
      )}
      <Director
        key={canvas.id}
        visible={panel === 'director'}
        saveState={saveState}
        workspace={w}
        assets={assets}
        insert={insertWorkflow}
        saveBrands={(brands) => change({ ...latest.current, brands })}
        saveProfiles={(profiles) => change({ ...latest.current, profiles })}
        close={close}
        feedback={feedback}
      />
      {panel === 'review' && (
        <AdReview
          canvas={canvas}
          profiles={w.profiles}
          assets={assets}
          insert={insertWorkflow}
          close={close}
          feedback={feedback}
        />
      )}
      {panel === 'canvases' && (
        <Canvases
          feedback={feedback}
          workspace={w}
          transfer={transferCanvas}
          fileState={fileState}
          open={(c, add) => selectCanvas(c.id, add ? c : undefined)}
          isBusy={(id) => (id === canvas.id ? busy : queue.isBusy(id))}
          remove={(id) => {
            if (fileRequest.current) return
            const replacement = removeCanvas(id)
            if (replacement) resetEditor()
          }}
          rename={(name) => {
            edit({ name }, false)
            close()
          }}
          insertCampaign={insertWorkflow}
          director={() => open('director')}
          review={() => open('review')}
          insert={(t) => {
            paste(t, {
              x: center().x - Math.min(...t.nodes.map((n) => n.position.x)),
              y: center().y - Math.min(...t.nodes.map((n) => n.position.y)),
            })
            fit()
          }}
          example={() => {
            example()
              .then(({ refs, canvas }) => {
                addAssets(refs)
                const name = availableCanvasName(latest.current.canvases, canvas.name)
                selectCanvas(canvas.id, { ...canvas, name })
              })
              .catch((e) => toast(msg(e)))
          }}
          close={close}
        />
      )}
      {panel === 'queue' && (
        <RunQueue queue={queue} notice={notice} close={close} studio={() => open('results')} />
      )}
      {panel === 'library' && (
        <Library
          feedback={feedback}
          paged={initial.runtime}
          assets={initial.runtime ? [] : Object.values(assets).sort((a, b) => b.created - a.created)}
          pick={(a) => {
            addAssets([a])
            addImage(a, target)
          }}
          files={(l) => void files(l, target)}
          preview={setPhoto}
          update={(a) => addAssets([a])}
          target={target ? nodesById.get(target)?.data : undefined}
          toast={toast}
          close={close}
        />
      )}
      {(panel === 'results' || panel === 'versions') && (
        <ResultStudio
          feedback={feedback}
          canvas={{ ...canvas, viewport: flow.getViewport() }}
          workspace={w}
          assets={assets}
          addAssets={addAssets}
          initialTab={panel}
          initialAssetId={target}
          close={close}
          restore={restore}
          extract={(asset) => {
            const node = block('image', 0, 0, { assetId: asset.id, title: title(asset) })
            const graph = { nodes: [node], edges: [] }
            paste(graph, freeSpace(now(), graph))
            fit()
          }}
          update={(a) => addAssets([a])}
        />
      )}
      {panel === 'settings' && (
        <Settings
          feedback={feedback}
          status={status}
          canvas={canvas}
          close={close}
          refresh={refresh}
          defaults={w.gpt}
          setDefaults={(gpt) => {
            modified()
            change({ ...latest.current, gpt })
          }}
        />
      )}
      {panel === 'template' && (
        <SaveTemplate
          canvas={canvas}
          close={close}
          feedback={feedback}
          submit={(name, graph) => {
            const workspace = latest.current
            change({ ...workspace, templates: [...workspace.templates, { ...graph, id: uid(), name }] })
            close()
            toast(
              t(
                '캔버스 관리 메뉴에서 템플릿을 불러올 수 있습니다.',
                'Open Manage canvases to use this template.',
              ),
            )
          }}
        />
      )}
      {panel === 'help' && (
        <Dialog title={t('캔버스 사용법', 'Canvas shortcuts')} close={close} feedback={feedback}>
          <dl className="editor-keys">
            {[
              ['A', t('노드 추가', 'Add node')],
              ['⌘K / Ctrl+K', t('이름이나 종류로 노드 찾기', 'Find a node by name or type')],
              ['↑ ↓ / Enter / Esc', t('결과 이동 · 선택 · 닫기', 'Navigate results · Choose · Close')],
              ['F', t('화면 맞춤', 'Fit to view')],
              ['← / →', t('Result Studio에서 이전 · 다음 이미지', 'Previous or next image in Result Studio')],
              ['0 / 1 / 2', t('원본 보기에서 화면 맞춤 · 100% · 200%', 'Fit, 100% or 200% in full screen')],
              ['⌘S', t('저장', 'Save')],
              ['⌘C / ⌘V', t('복사 · 붙여넣기', 'Copy · Paste')],
              ['⌘D / Option ' + t('드래그', 'drag'), t('복제', 'Duplicate')],
              ['⌘G', t('그룹화', 'Group')],
              ['⌘Z / ⇧⌘Z', t('실행 취소 · 다시 실행', 'Undo · Redo')],
              ['⌘Enter', t('선택 영역 실행', 'Run selection')],
            ].map(([keys, action]) => (
              <div key={keys}>
                <dt>{action}</dt>
                <dd>
                  <kbd>{keys}</kbd>
                </dd>
              </div>
            ))}
          </dl>
          <p>
            {t(
              'Windows에서는 ⌘ 대신 Ctrl, Option 대신 Alt를 사용하세요.',
              'On Windows, use Ctrl for ⌘ and Alt for Option.',
            )}
          </p>
          <p>
            {t(
              '빈 공간을 더블클릭하거나 노드의 포트를 빈 곳으로 끌어 새 노드를 연결하세요. 연결선을 더블클릭하면 해제됩니다.',
              'Double-click the canvas to add a node. Drag from a port to empty space to connect a new node. Double-click a connection to remove it.',
            )}
          </p>
          <p>
            {t(
              '노드 이름을 두 번 클릭해 바꿉니다. 프롬프트에 @를 입력하면 이미지를 검색해 바로 연결합니다.',
              'Double-click a node title to rename it. Type @ in a prompt to find and connect an image.',
            )}
          </p>
          <p>
            {t(
              'Result Studio에서 생성 결과의 입력과 연결을 복원할 수 있습니다. 캔버스 버전 탭에서는 전체 작업을 저장하고 새 캔버스로 열 수 있습니다.',
              'Restore inputs and connections in Result Studio. Use Canvas versions to save the entire canvas and reopen it as a copy.',
            )}
          </p>
          <p>
            {t(
              '영역을 드래그해 선택하고 Space를 누른 채 드래그해 이동합니다. 트랙패드로 이동하고 핀치나 마우스 휠로 확대·축소합니다.',
              'Drag to select. Hold Space and drag to pan, or scroll with the trackpad. Pinch or turn the mouse wheel to zoom.',
            )}
          </p>
        </Dialog>
      )}
      {panel === 'run' && proposal && (
        <RunApproval
          feedback={feedback}
          title={commands[proposal.options.scope]}
          proposal={proposal}
          canvas={canvas}
          subscription={!!status.chatgpt}
          assets={assets}
          close={close}
          confirm={confirm}
        />
      )}
      {asset && (
        <ImageViewer
          key={asset.id}
          asset={asset}
          close={() => setPhoto(undefined)}
          studio={busy ? undefined : () => open('results', asset.id)}
        />
      )}
      {!panel && feedback}
    </div>
  )
}
