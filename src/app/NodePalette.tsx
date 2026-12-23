import { useId, useMemo, useRef, useState } from 'react'
import type { XYPosition } from '@xyflow/react'
import {
  Bot,
  Combine,
  Download,
  Frame,
  GalleryHorizontalEnd,
  ImagePlus,
  NotebookPen,
  Plus,
  Save,
  Scaling,
  ScanSearch,
  Search,
  Sparkles,
  Type,
  Workflow,
} from 'lucide-react'
import { canLink } from '../../shared/graph/engine'
import { nodeCatalog } from '../../shared/graph/nodeTypes'
import { t } from '../../shared/i18n'
import { searchText } from '../../shared/search'
import { kinds, type Graph, type Kind } from '../../shared/model'
import { block } from '../canvas/graph'
import { showModal } from './Dialogs'
import './node-palette.css'

export type AddPoint = XYPosition & { source?: string; target?: string }
export type NodeMenu = { mode: 'add'; at?: AddPoint } | { mode: 'find' }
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
const tools: Kind[] = ['image', 'prompt', 'generate', 'compare', 'note', 'group']

export function NodeToolbar({
  open,
  add,
  arrange,
  saveTemplate,
  empty,
}: {
  open: (menu: NodeMenu) => void
  add: (kind: Kind) => void
  arrange: () => void
  saveTemplate: () => void
  empty: boolean
}) {
  const create = t('노드 추가', 'Add node')
  const find = t('노드 찾기', 'Find node')
  return (
    <div className="dock toolbar">
      <button
        className="add"
        title={create + ' · A'}
        aria-label={create}
        aria-keyshortcuts="A"
        aria-haspopup="dialog"
        onClick={() => open({ mode: 'add' })}
      >
        <Plus />
        {create}
      </button>
      <button
        className="find"
        title={find + ' · ⌘K / Ctrl+K'}
        aria-label={find}
        aria-keyshortcuts="Meta+K Control+K"
        aria-haspopup="dialog"
        onClick={() => open({ mode: 'find' })}
      >
        <Search />
        <span>{find}</span>
      </button>
      <span className="divider" />
      {tools.map((kind) => {
        const Icon = icons[kind]
        const { title, description } = nodeCatalog[kind]
        return (
          <button
            key={kind}
            className="quick-add"
            data-kind={kind}
            aria-label={title}
            title={title + ' · ' + description}
            onClick={() => add(kind)}
          >
            <Icon />
          </button>
        )
      })}
      <span className="divider" />
      <button title={t('자동 정렬', 'Auto arrange')} onClick={arrange}>
        <Workflow />
      </button>
      <button title={t('템플릿 저장', 'Save template')} disabled={empty} onClick={saveTemplate}>
        <Save />
      </button>
    </div>
  )
}

function entries(graph: Graph, menu: NodeMenu) {
  if (menu.mode === 'find') {
    const nodes = new Map(graph.nodes.map((n) => [n.id, n]))
    return graph.nodes.flatMap(({ hidden, parentId, id, data }) => {
      const parent = parentId ? nodes.get(parentId) : undefined
      if (hidden || parent?.hidden) return []
      const type = nodeCatalog[data.kind]
      const title = data.title || type.title
      const detail = title === type.title ? type.description : type.title
      return [{ id, kind: data.kind, title, detail: parent ? parent.data.title + ' · ' + detail : detail }]
    })
  }
  const { source, target } = menu.at ?? {}
  return kinds
    .filter((kind) => {
      if (!source && !target) return true
      const temp = block(kind, 0, 0)
      return canLink(
        { nodes: [...graph.nodes, temp], edges: graph.edges },
        source ?? temp.id,
        target ?? temp.id,
      )
    })
    .map((kind) => ({
      id: kind,
      kind,
      title: nodeCatalog[kind].title,
      detail: nodeCatalog[kind].description,
    }))
}

export function NodePalette({
  graph,
  menu,
  add,
  find,
  close,
}: {
  graph: Graph
  menu: NodeMenu
  add: (kind: Kind, at?: AddPoint) => void
  find: (id: string) => void
  close: () => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  const at = menu.mode === 'add' ? menu.at : undefined
  const finding = menu.mode === 'find'
  const label = finding
    ? t('노드 찾기', 'Find node')
    : at?.source || at?.target
      ? t('연결할 노드 추가', 'Add a connected node')
      : t('노드 추가', 'Add node')
  const all = useMemo(() => entries(graph, menu), [graph, menu])
  const term = searchText(query.trim())
  const matches = all.filter(({ kind, title }) => {
    const type = nodeCatalog[kind]
    return [title, kind, type.title, type.description].some((text) => searchText(text).includes(term))
  })
  const current = matches[active] ? active : 0
  function choose(index: number) {
    const entry = matches[index]
    if (!entry) return
    if (finding) find(entry.id)
    else add(entry.kind, at)
  }
  return (
    <dialog
      className="palette-layer"
      ref={showModal}
      aria-label={label}
      onCancel={close}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
      onContextMenu={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        close()
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div
        className="pop node-palette"
        style={
          at && {
            left: `clamp(10px, ${at.x - 16}px, 100vw - var(--width) - 10px)`,
            top: `clamp(10px, ${at.y - 16}px, 100dvh - var(--height) - 10px)`,
            transform: 'none',
          }
        }
      >
        <header>
          <strong>{label}</strong>
          <span>{matches.length}</span>
        </header>
        <div className="palette-query">
          <Search />
          <input
            data-initial-focus
            role="combobox"
            aria-label={label}
            aria-expanded
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={matches.length ? listId + '-' + current : undefined}
            placeholder={
              finding ? t('이름 또는 종류로 검색', 'Search by name or type') : t('노드 검색', 'Search nodes')
            }
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
              list.current?.scrollTo(0, 0)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              if (event.key === 'Enter') {
                event.preventDefault()
                if (!event.metaKey && !event.ctrlKey) choose(current)
              } else if (matches.length && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                event.preventDefault()
                const next = (current + (event.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length
                setActive(next)
                list.current?.children[next]?.scrollIntoView({ block: 'nearest' })
              }
            }}
          />
        </div>
        <div className="palette-list" ref={list} role="listbox" aria-label={label} id={listId}>
          {matches.map(({ id, kind, title, detail }, index) => {
            const Icon = icons[kind]
            return (
              <button
                key={id}
                id={listId + '-' + index}
                role="option"
                aria-selected={index === current}
                tabIndex={-1}
                title={title + ' · ' + detail}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(index)}
                onClick={() => choose(index)}
              >
                <Icon data-output={nodeCatalog[kind].output} />
                <span>{title}</span>
                <small>{detail}</small>
              </button>
            )
          })}
        </div>
        {!matches.length && (
          <p role="status">
            {finding && !all.length
              ? t('캔버스에 노드가 없습니다.', 'This canvas has no nodes.')
              : t('일치하는 노드가 없습니다.', 'No matching nodes.')}
          </p>
        )}
        <footer>
          <kbd>↑ ↓</kbd> {t('이동', 'Navigate')}
          <kbd>Enter</kbd> {finding ? t('바로 가기', 'Go to') : t('추가', 'Add')}
          <kbd>Esc</kbd> {t('닫기', 'Close')}
        </footer>
      </div>
    </dialog>
  )
}
