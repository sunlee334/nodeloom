import { useEffect, useRef, useState, type MouseEvent as MouseEv } from 'react'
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
  X,
  CloudCheck,
  Copy,
  Trash2,
  Ungroup,
  Save,
  ImagePlus,
  Type,
  Sparkles,
  ScanSearch,
  GalleryHorizontalEnd,
  Download,
  NotebookPen,
  Frame,
  Combine,
  Bot,
  Scaling,
  Layers3,
  MousePointer2,
  Hand,
} from 'lucide-react'
import { language, setLanguage, t } from '../../shared/i18n'
import { BlockView } from '../canvas/blocks/Blocks'
import { BlockContext } from '../canvas/blocks/context'
import { api, byId, msg, uid, download, usd } from '../api'
import { inputs, invalidate, canLink } from '../../shared/graph/engine'
import { nodeCatalog } from '../../shared/graph/nodeTypes'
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
import {
  type Block,
  type Asset,
  type Kind,
  type Graph,
  type Data,
  type Scope,
  kinds,
} from '../../shared/model'
import { useExecution } from '../runs/useExecution'
import { active, type Initial, useWorkspace, referencedAssets } from './workspace'
import { Dialog, Projects, Library, SaveTemplate, Inspector, Settings } from './Dialogs'
import { RunQueue } from '../runs/RunQueue'
import { pending } from '../runs/useQueue'
import { ResultStudio } from '../studio/ResultStudio'
import { restoreGraph } from '../studio/recipes'
import { mentionIds } from '../../shared/graph/mentions'
import { branchName, forkVersion, freeSpace } from '../studio/restore'
import type { RestoreRequest } from '../../shared/history'
const nodeTypes = { block: BlockView }
const icons = {
  image: ImagePlus,
  prompt: Type,
  generate: Sparkles,
  assistant: Bot,
  merge: Combine,
  analyze: ScanSearch,
  compare: GalleryHorizontalEnd,
  upscale: Scaling,
  output: Download,
  note: NotebookPen,
  group: Frame,
}
const fitOptions = {
  padding: { x: '54px', bottom: innerWidth < 840 ? '135px' : '96px', top: '34px' },
  maxZoom: 1.18,
} as const
type Panel =
  'queue' | 'projects' | 'library' | 'template' | 'help' | 'settings' | 'run' | 'results' | 'versions'
type Position = XYPosition & { source?: string; target?: string }
const title = (a: Asset) => a.name.replace(/\.[a-z0-9]+$/i, '')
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
    flush,
    receive,
    edit,
    change,
    now,
    checkpoint,
    history,
    switchTo,
    undo,
    redo,
  } = useWorkspace(initial.workspace)
  const canvas = active(w),
    current = canvas.nodes.filter((n) => n.selected)
  const selected = selection(canvas)
  const [assets, setAssets] = useState(initial.assets)
  const flow = useReactFlow<Block>()
  const [zoom, setZoom] = useState(canvas.viewport?.zoom ?? 1),
    [pan, setPan] = useState(false)
  const [panel, setPanel] = useState<Panel>()
  const [target, setTarget] = useState<string>()
  const [photo, setPhoto] = useState<string>()
  const [inspector, setInspector] = useState<string>()
  const [popup, setPopup] = useState<Position>()
  const [runMenu, setRunMenu] = useState(false)
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef(0)
  const [guide, setGuide] = useState<Partial<XYPosition>>({})
  const clipboard = useRef<Graph>(undefined)
  const dragCopy = useRef<Graph>(undefined)
  const [menuNode, setMenuNode] = useState<string>()
  const [dropState, setDropState] = useState(false)
  const focus = canvas.nodes.find((n) => n.id === inspector)
  const focusMenu = canvas.nodes.find((n) => n.id === menuNode)
  const asset = photo ? assets[photo] : undefined
  function toast(s: string) {
    clearTimeout(noticeTimer.current)
    setNotice(s)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 4500)
  }
  function close() {
    setPanel(undefined)
    setTarget(undefined)
    setPopup(undefined)
    setRunMenu(false)
    setMenuNode(undefined)
    setSearch('')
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
  const { queue, phase, busy, choosing, proposal, status, ask, confirm, resume, stop, modified, refresh } =
    useExecution(initial.status, {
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
      nodes: scene.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...part } } : n)),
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
  function newBlock(
    kind: Kind,
    pos?: XYPosition,
    source?: string,
    dest?: string,
    partial: Partial<Data> = {},
  ) {
    const g = now()
    if (kind === 'group' && g.nodes.some((n) => n.selected && !n.parentId && n.data.kind !== 'group')) {
      commit(group(g))
      close()
      return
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
    close()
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
    const { text, literalMentions, ...rest } = n.data
    const prompt = block('prompt', n.position.x - 360, n.position.y + 135, { text, literalMentions })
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
    const g = now(),
      to = g.nodes.find((n) => n.id === dest)
    if (dest && !to) return
    if (to?.data.kind === 'image') {
      patch(to.id, { assetId: a.id, title: title(a) })
      close()
      return
    }
    if (to)
      pos = {
        x: to.position.x - 340,
        y: to.position.y + 285 * g.edges.filter((e) => e.target === dest).length,
      }
    newBlock('image', pos, undefined, dest, { assetId: a.id, title: title(a) })
  }
  async function files(list: File[], dest?: string, pos?: XYPosition) {
    if (!list.length) return
    const start = pos ?? center(),
      original = now().id
    close()
    try {
      for (const [i, file] of list.entries()) {
        const item = await api.upload(file)
        addAssets([item])
        if (now().id !== original) continue
        addImage(
          item,
          dest,
          pos || list.length > 1
            ? { x: start.x + 280 * (i % 3), y: start.y + 360 * Math.floor(i / 3) }
            : undefined,
        )
      }
      if (list.length > 1) fit()
    } catch (e) {
      toast(msg(e))
    }
  }
  function pop(p: Position, id?: string) {
    close()
    setMenuNode(id)
    setPopup(p)
  }
  function selectCanvas(id: string, add?: typeof canvas) {
    modified()
    switchTo(id, add)
    close()
    setInspector(undefined)
    setZoom(add?.viewport?.zoom ?? 1)
  }
  function restore(request: RestoreRequest) {
    if (busy || now().id !== canvas.id)
      throw new Error(
        t('현재 Canvas를 확인한 뒤 다시 열어 주세요.', 'Check the current canvas and try again.'),
      )
    const { canvases } = latest.current
    if (request.kind === 'version') {
      const { canvas: source, version } = request
      if (source.id !== version.canvasId)
        throw new Error(
          t('저장된 Canvas 버전을 확인할 수 없습니다.', 'Could not verify this canvas version.'),
        )
      const name = branchName(canvases, source.project, version.name + t(' · 분기', ' · Branch'))
      const branch = forkVersion(source, version.id, name)
      selectCanvas(branch.id, branch)
      toast(t('저장한 버전을 새 Canvas로 열었습니다.', 'Opened the saved version in a new canvas.'))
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
          '원본 Canvas가 없어 최신 입력을 사용할 수 없습니다.',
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
      const name = branchName(canvases, canvas.project, title(assets[assetId]) + t(' · 복원', ' · Restored'))
      const branch = { ...empty(canvas.project, name), ...copyGraph(graph) }
      selectCanvas(branch.id, branch)
      toast(t('새 Canvas에 복원했습니다.', 'Restored to a new canvas.'))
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
    if (e.key === 'Escape') {
      if (photo) setPhoto(undefined)
      else {
        close()
        setInspector(undefined)
      }
      return
    }
    if (panel || photo || e.isComposing) return
    const text = (e.target as Element)?.closest('input,textarea,select,[contenteditable=true]')
    const cmd = e.metaKey || e.ctrlKey
    if (cmd && e.key === 'Enter') {
      e.preventDefault()
      ask('selected')
      return
    }
    if (text) return
    if (cmd) {
      switch (e.key.toLowerCase()) {
        case 'z':
          modified()
          history(e.shiftKey)
          break
        case 'c':
          if (!selected.length) return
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
    } else if (e.key === 'f') fit()
  }
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (panel || photo || (e.target as Element)?.closest('input,textarea,[contenteditable=true]')) return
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
  const tools: Kind[] = ['image', 'prompt', 'generate', 'compare', 'note', 'group']
  const allowed = kinds
    .filter((kind) => {
      if (!popup?.source && !popup?.target) return true
      const temp = block(kind, 0, 0)
      return canLink(
        { nodes: [...canvas.nodes, temp], edges: canvas.edges },
        popup.source ?? temp.id,
        popup.target ?? temp.id,
      )
    })
    .filter((k) => {
      const { title, description } = nodeCatalog[k]
      return (title + description).toLowerCase().includes(search.toLowerCase())
    })
  const offer = popup && flow.screenToFlowPosition(popup)
  function chooseKind(kind: Kind) {
    if (!offer || !popup) return
    if (!popup.source && !popup.target && popup.y > innerHeight - 80) {
      newBlock(kind)
      return
    }
    newBlock(kind, { x: offer.x - (popup.target ? 300 : 0), y: offer.y - 55 }, popup.source, popup.target)
  }
  function nodeActions(ids: string[]) {
    return (['node', 'until', 'from', 'selected', 'all'] as const).map((s) => (
      <button key={s} disabled={(s !== 'all' && !ids.length) || busy} onClick={() => ask(s, ids)}>
        <Play />
        {commands[s]}
      </button>
    ))
  }
  return (
    <div className="app">
      <header className="topbar">
        <button
          className="brand"
          onClick={() => open('projects')}
          aria-label={t('프로젝트 열기', 'Open projects')}
        >
          <img alt="" src="/mark.svg" />
          Nodeloom
        </button>
        <div className="divider" />
        <button
          className="crumb"
          onClick={() => open('projects')}
          title={t('프로젝트 목록 및 이름 변경', 'Manage and rename projects')}
        >
          <FolderOpen />
          <span>
            {canvas.project} <i>/</i>{' '}
          </span>
          <strong>{canvas.name}</strong>
          <ChevronDown />
        </button>
        <button className="saved" onClick={() => void flush()} title={save}>
          <CloudCheck />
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
              {t('현재 Canvas', 'This canvas')} <b>{usd(status.costs[canvas.id] ?? 0)}</b>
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
        >
          <LibraryBig />
          <span>{t('라이브러리', 'Library')}</span>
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
          const id = e.dataTransfer.getData('application/nodeloom-asset')
          const pos = flow.screenToFlowPosition(point(e))
          const hovered =
            (e.target as Element).closest('.react-flow__node:has(.nl-image)')?.getAttribute('data-id') ??
            undefined
          if (assets[id]) addImage(assets[id], hovered, pos)
          else
            void files(
              Array.from(e.dataTransfer.files),
              e.dataTransfer.files.length === 1 ? hovered : undefined,
              pos,
            )
        }}
        onDoubleClick={(e) => {
          if ((e.target as Element).classList.contains('react-flow__pane')) pop(point(e))
        }}
      >
        <BlockContext.Provider
          value={{
            graph: canvas,
            assets,
            phase,
            status,
            defaults: w.gpt,
            patch,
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
                pop({ ...point(e), [s.fromHandle?.type === 'target' ? 'target' : 'source']: s.fromNode.id })
              }
            }}
            onPaneClick={() => {
              close()
              setInspector(undefined)
            }}
            onPaneContextMenu={(e) => {
              e.preventDefault()
              pop(point(e))
            }}
            onNodeContextMenu={(e, n) => {
              e.preventDefault()
              pop(point(e), n.id)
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
            <button className="solid" onClick={() => open('library')}>
              {t('라이브러리에서 선택', 'Choose from library')}
            </button>
          </div>
        )}
        {dropState && <div className="drop">{t('이미지를 여기에 놓으세요', 'Drop images here')}</div>}
      </main>
      <div className="dock toolbar">
        <button
          title={t('노드 추가', 'Add node')}
          className="add"
          aria-label={t('노드 추가', 'Add node')}
          onClick={(e) => pop({ x: e.clientX, y: e.clientY })}
        >
          <Plus />
        </button>
        <span className="divider" />
        {tools.map((k) => {
          const Icon = icons[k]
          const { title, description } = nodeCatalog[k]
          return (
            <button
              key={k}
              aria-label={title}
              title={title + ' · ' + description}
              onClick={() => newBlock(k)}
            >
              <Icon />
            </button>
          )
        })}
        <span className="divider" />
        <button title={t('자동 정렬', 'Auto arrange')} onClick={autoLayout}>
          <Workflow />
        </button>
        <button
          title={t('템플릿 저장', 'Save template')}
          disabled={!canvas.nodes.length}
          onClick={() => open('template')}
        >
          <Save />
        </button>
      </div>
      <div className="dock tools-left">
        <button
          title={t('선택 도구', 'Select')}
          className={!pan ? 'current' : ''}
          onClick={() => setPan(false)}
        >
          <MousePointer2 />
        </button>
        <button title={t('이동 도구', 'Pan')} className={pan ? 'current' : ''} onClick={() => setPan(true)}>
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
              onClick={() => resume(id)}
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
          canvas={canvas}
          node={focus}
          compiled={inputs(canvas, focus.id)}
          close={() => setInspector(undefined)}
          move={moveLink}
          unlink={unlink}
        />
      )}
      {(runMenu || popup) && (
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
            {t('Canvas 버전', 'Canvas versions')}
          </button>
          <button onClick={() => open('template')}>
            <Layers3 />
            {t('템플릿 저장', 'Save template')}
          </button>
          <button onClick={() => open('projects')}>
            <FilePlus />
            {t('Canvas 관리', 'Manage canvases')}
          </button>
        </div>
      )}
      {popup && (
        <div
          className="pop"
          style={{
            left: Math.max(8, Math.min(popup.x - 10, innerWidth - 272)),
            top: Math.max(8, Math.min(popup.y - 15, innerHeight - (focusMenu ? 360 : 474))),
          }}
        >
          {focusMenu ? (
            <>
              {nodeActions([focusMenu.id])}
              <hr />
              <button
                onClick={() => {
                  paste(subset(canvas, [focusMenu]))
                }}
              >
                <Copy />
                {t('복제', 'Duplicate')}
              </button>
              <button onClick={() => remove([focusMenu.id])}>
                <Trash2 />
                {t('삭제', 'Delete')}
              </button>
            </>
          ) : (
            <>
              <input
                autoFocus
                placeholder={t('노드 검색', 'Search nodes')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && allowed.length)
                    chooseKind(allowed[0])
                }}
              />
              {allowed.map((k) => {
                const Icon = icons[k]
                const { title, description } = nodeCatalog[k]
                return (
                  <button key={k} onClick={() => chooseKind(k)}>
                    <Icon />
                    {title} <small>{description}</small>
                  </button>
                )
              })}
              {!allowed.length && <p>{t('추가할 노드가 없습니다.', 'No matching nodes.')}</p>}
            </>
          )}
        </div>
      )}
      {panel === 'projects' && (
        <Projects
          workspace={w}
          open={(c, add) => selectCanvas(c.id, add ? c : undefined)}
          rename={(project, name) => {
            edit({ project, name }, false)
            close()
          }}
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
                selectCanvas(canvas.id, canvas)
              })
              .catch((e) => toast(msg(e)))
          }}
          close={close}
        />
      )}
      {panel === 'queue' && <RunQueue queue={queue} close={close} studio={() => open('results')} />}
      {panel === 'library' && (
        <Library
          paged={initial.runtime}
          assets={initial.runtime ? [] : Object.values(assets).sort((a, b) => b.created - a.created)}
          pick={(a) => {
            addAssets([a])
            addImage(a, target)
          }}
          files={(l) => void files(l, target)}
          preview={setPhoto}
          update={(a) => addAssets([a])}
          target={target}
          toast={toast}
          close={close}
        />
      )}
      {(panel === 'results' || panel === 'versions') && (
        <ResultStudio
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
          count={selected.length || canvas.nodes.length}
          close={close}
          submit={(name, refs) => {
            const graph = copyGraph(
              subset(canvas, selected.length ? selected : canvas.nodes),
              undefined,
              true,
              refs,
            )
            change({ ...w, templates: [...w.templates, { ...graph, id: uid(), name }] })
            close()
            toast(
              t(
                '프로젝트 메뉴에서 템플릿을 불러올 수 있습니다.',
                'Open the Projects menu to use this template.',
              ),
            )
          }}
        />
      )}
      {panel === 'help' && (
        <Dialog title={t('Canvas 사용법', 'Canvas shortcuts')} close={close}>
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
              'Result Studio에서 생성 결과의 입력과 연결을 복원할 수 있습니다. Canvas 버전 탭에서는 전체 작업을 저장하고 새 Canvas로 열 수 있습니다.',
              'Restore inputs and connections in Result Studio. Use Canvas versions to save the entire canvas and reopen it as a copy.',
            )}
          </p>
          <p>
            {t(
              '영역을 드래그해 선택하고 Space를 누른 채 드래그해 이동합니다. 트랙패드로 이동하고 핀치나 마우스 휠로 확대·축소합니다.',
              'Drag to select. Hold Space and drag to pan, or scroll with the trackpad. Pinch or turn the mouse wheel to zoom.',
            )}
          </p>
          <p>
            {t('⌘C / ⌘V\u3000복사 · 붙여넣기', '⌘C / ⌘V\u3000Copy · Paste')}
            <br />
            {t('⌘D / Option 드래그\u3000복제', '⌘D / Option-drag\u3000Duplicate')}
            <br />
            {t('⌘G\u3000그룹화', '⌘G\u3000Group')}
            <br />
            {t('⌘Enter\u3000선택 영역 실행', '⌘Enter\u3000Run selection')}
            <br />
            {t('⌘Z / ⇧⌘Z\u3000실행 취소 · 다시 실행', '⌘Z / ⇧⌘Z\u3000Undo · Redo')}
            <br />
            {t('F\u3000화면 맞춤', 'F\u3000Fit to view')}
          </p>
        </Dialog>
      )}
      {panel === 'run' && proposal && (
        <Dialog modal title={commands[proposal.options.scope]} close={close}>
          <p>
            {t(
              `예상 요청 ${proposal.count.requests}건 · 생성 ${proposal.count.images}장`,
              `Estimated requests ${proposal.count.requests} · Images ${proposal.count.images}`,
            )}
            {!status.chatgpt && t(' · 약 ', ' · About ') + usd(proposal.count.cost)}
          </p>
          <p>
            {proposal.count.cost === 0
              ? t('Mac에서 처리합니다.', 'This runs locally on your Mac.')
              : status.chatgpt
                ? t(
                    'OpenAI에 프롬프트와 연결한 이미지를 보냅니다. ChatGPT 구독 한도를 사용하며 유료 API로 전환하지 않습니다.',
                    'Your prompt and connected images will go to OpenAI using your ChatGPT allowance. Nodeloom will never switch to API billing automatically.',
                  )
                : t(
                    'OpenAI에 입력한 텍스트와 연결한 이미지를 보냅니다. 실제 비용은 입력과 응답에 따라 달라집니다.',
                    'Your text and connected images will go to OpenAI. Charges depend on the input and response.',
                  )}
          </p>
          {proposal.optimized.length > 0 && status.chatgpt && (
            <p>
              {t(
                '최적화를 켠 노드는 최대 1,536px WebP 사본을 보냅니다.',
                'Nodes with optimization enabled send WebP copies up to 1,536 px.',
              )}
              {' · '}
              {[...new Set(proposal.optimized)]
                .map((id) => assets[id])
                .filter(Boolean)
                .map((asset) => asset.width + '×' + asset.height)
                .join(', ')}
            </p>
          )}
          <button className="solid" onClick={confirm}>
            {t('실행', 'Run')}
          </button>
        </Dialog>
      )}
      {asset && (
        <div className="lightbox" onClick={() => setPhoto(undefined)}>
          <img src={asset.url} alt={asset.name} />
          <div>
            {asset.name} · {asset.width} × {asset.height}{' '}
            <button disabled={busy} onClick={() => open('results', asset.id)}>
              <Images /> Result Studio
            </button>
            <button
              className="icon"
              aria-label={t('다운로드', 'Download')}
              onClick={(e) => {
                e.stopPropagation()
                download(asset.id)
              }}
            >
              <Download />
            </button>
            <button className="icon" aria-label={t('닫기', 'Close')}>
              <X />
            </button>
          </div>
        </div>
      )}
      {notice && (
        <div className="toast" role="status" onClick={() => setNotice('')}>
          {notice}
        </div>
      )}
    </div>
  )
}
