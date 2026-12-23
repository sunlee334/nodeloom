import { AtSign, FileOutput, Link2, Plus } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Block } from '../../../shared/model'
import { t } from '../../../shared/i18n'
import { searchText } from '../../../shared/search'
import { canLink } from '../../../shared/graph/engine'
import { mentionIds, promptTokens } from '../../../shared/graph/mentions'
import { useBlocks, type BodyProps } from './context'

function readText(root: HTMLElement) {
  // Chromium keeps a final newline or <br> for the caret in a plaintext editor.
  return readNode(root).replace(/\n$/, '')
}

function readNode(root: Node): string {
  if (root instanceof HTMLElement) {
    if (root.dataset.ref) return '@[' + root.dataset.ref + ']'
    if (
      root instanceof HTMLDivElement &&
      root.childNodes.length === 1 &&
      root.firstChild instanceof HTMLBRElement
    )
      return ''
    if (root.tagName === 'BR') return '\n'
  }
  if (root.nodeType === Node.TEXT_NODE) return root.textContent ?? ''
  return Array.from(root.childNodes, (child) => {
    const previous = child.previousSibling
    const newLine =
      previous &&
      !(previous instanceof HTMLBRElement) &&
      (child instanceof HTMLDivElement || previous instanceof HTMLDivElement)
    return (newLine ? '\n' : '') + readNode(child)
  }).join('')
}

function makeTag(id: string) {
  const tag = document.createElement('span')
  tag.dataset.ref = id
  tag.contentEditable = 'false'
  return tag
}

function queryAtCaret(root: HTMLElement) {
  const selection = window.getSelection()
  const anchor = selection?.anchorNode
  if (!selection?.isCollapsed || !anchor || !root.contains(anchor) || anchor.nodeType !== Node.TEXT_NODE)
    return
  const end = selection.anchorOffset
  const match = anchor.textContent?.slice(0, end).match(/@([^@\n\s]*)$/)
  if (!match) return
  const range = new Range()
  range.setStart(anchor, end - match[0].length)
  range.setEnd(anchor, end)
  return { range, term: searchText(match[1]) }
}

export function PromptEditor({ id, data }: BodyProps) {
  const { graph, patch, assets, link, library, extractPrompt } = useBlocks()
  const editor = useRef<HTMLDivElement>(null)
  const mentionEdit = useRef<{
    range: Range
    restore: DocumentFragment
    text: string
    redo: boolean
  } | null>(null)
  const [query, setQuery] = useState<ReturnType<typeof queryAtCaret>>()
  const [highlight, setHighlight] = useState(0)
  const [tip, setTip] = useState<string>()
  const text = data.text ?? ''
  const connected = new Set(graph.edges.filter((e) => e.target === id).map((e) => e.source))
  const imageId = (node?: Block) => node?.data.assetId ?? node?.data.selected ?? node?.data.batch?.[0]
  const images = graph.nodes
    .filter(
      (n) =>
        n.id !== id &&
        (n.data.kind === 'image' ||
          (['generate', 'upscale', 'compare'].includes(n.data.kind) && imageId(n))) &&
        (connected.has(n.id) || (query && canLink(graph, n.id, id))),
    )
    .sort((a, b) => Number(connected.has(b.id)) - Number(connected.has(a.id)))
  const options = query
    ? images.filter(({ data: d }) =>
        [d.title, d.role].some((value) => value != null && searchText(value).includes(query.term)),
      )
    : []
  const tokens = promptTokens(data)
  const missing = tokens.some(({ id }) => id && !connected.has(id))

  useLayoutEffect(() => {
    const root = editor.current
    if (!root) return
    if (readText(root) !== text) {
      mentionEdit.current = null
      root.replaceChildren(
        ...tokens.map(({ text, id }) => (id ? makeTag(id) : document.createTextNode(text))),
      )
      if (text.endsWith('\n')) root.append(document.createElement('br'))
    }
    for (const tag of root.querySelectorAll<HTMLElement>('[data-ref]')) {
      const source = images.find((n) => n.id === tag.dataset.ref)
      tag.textContent = '@' + (source?.data.title || t('삭제된 이미지', 'Deleted image'))
      tag.classList.toggle('nl-disconnected', !source || !connected.has(source.id))
    }
  })

  useLayoutEffect(() => {
    const root = editor.current
    if (!root) return
    // A grouped native undo can cross a manual mention. Pair each skipped step with its redo.
    let skipped = 0
    const guardHistory = (e: InputEvent) => {
      const edit = mentionEdit.current
      const undo = e.inputType === 'historyUndo'
      const redo = skipped > 0 && e.inputType === 'historyRedo'
      if ((undo || redo) && edit && !edit.redo && readText(root) === edit.text) {
        e.preventDefault()
        skipped += undo ? 1 : -1
      } else skipped = 0
    }
    root.addEventListener('beforeinput', guardHistory)
    return () => root.removeEventListener('beforeinput', guardHistory)
  }, [])

  function sync() {
    const root = editor.current
    if (!root) return
    if (root.innerHTML === '<br>') root.replaceChildren()
    const value = readText(root)
    if (text !== value) {
      const change: Partial<typeof data> = { text: value }
      if (data.literalMentions) {
        const tags = new Set(
          Array.from(root.querySelectorAll<HTMLElement>('[data-ref]'), (tag) => tag.dataset.ref),
        )
        change.literalMentions = mentionIds(change).filter((ref) => !tags.has(ref))
      }
      patch(id, change)
    }
    setQuery(queryAtCaret(root))
    setHighlight(0)
    return value
  }

  function replaceMention(range: Range, replacement: DocumentFragment, redo = false) {
    const root = editor.current
    if (!root?.contains(range.commonAncestorContainer)) return
    const restore = range.extractContents()
    const last = replacement.lastChild
    const singleText = last instanceof Text && !last.previousSibling
    const { startContainer, startOffset } = range
    const selection = window.getSelection()
    if (singleText && startContainer instanceof Text) {
      // Retain the text node referenced by the browser's typing history.
      startContainer.insertData(startOffset, last.data)
      range.setEnd(startContainer, startOffset + last.length)
      selection?.collapse(startContainer, range.endOffset)
    } else {
      if (last) range.insertNode(replacement)
      if (last instanceof Text) selection?.collapse(last, last.length)
      else selection?.collapse(range.endContainer, range.endOffset)
      if (redo && singleText) root.normalize()
    }
    const value = sync()
    if (value !== undefined) mentionEdit.current = { range, restore, text: value, redo }
  }

  function startMention() {
    const root = editor.current
    const selection = window.getSelection()
    if (!root || !selection) return
    root.focus()
    const range = selection.rangeCount ? selection.getRangeAt(0) : new Range()
    if (!root.contains(range.commonAncestorContainer)) {
      range.selectNodeContents(root)
      range.collapse(false)
    }
    const marker = new DocumentFragment()
    marker.append('@')
    replaceMention(range, marker)
  }

  function insert(node: Block) {
    if (!query || !editor.current?.contains(query.range.commonAncestorContainer)) return
    const mention = new DocumentFragment()
    mention.append(makeTag(node.id), ' ')
    if (!connected.has(node.id)) link(node.id, id)
    replaceMention(query.range, mention)
  }

  const prompt = data.kind === 'prompt'
  const preview = imageId(images.find((n) => n.id === tip))
  return (
    <div className={'nl-editor nodrag nopan' + (prompt ? ' nl-long' : '')}>
      <div
        ref={editor}
        role="textbox"
        contentEditable="plaintext-only"
        aria-label={prompt ? t('공통 프롬프트', 'Shared prompt') : t('장면 설명', 'Scene description')}
        aria-multiline
        data-placeholder={
          prompt
            ? t(
                '공통 프롬프트를 작성하세요. @로 이미지를 참조합니다.',
                'Write a shared prompt. Use @ to reference an image.',
              )
            : t('원하는 장면을 입력하세요. @로 이미지 참조', 'Describe a scene. Use @ to reference an image.')
        }
        className="nl-edit nowheel"
        spellCheck={false}
        onInput={() => {
          const edit = mentionEdit.current
          if (edit?.redo || edit?.range.collapsed) mentionEdit.current = null
          sync()
        }}
        onPaste={(e) => {
          const root = e.currentTarget
          if (e.clipboardData.getData('text/plain').endsWith('\n') && !root.innerText.endsWith('\n'))
            root.append('\n')
        }}
        onBlur={() => setQuery(undefined)}
        onClick={(e) => setQuery(queryAtCaret(e.currentTarget))}
        onMouseOver={(e) => setTip(e.target instanceof HTMLElement ? e.target.dataset.ref : undefined)}
        onMouseLeave={() => setTip(undefined)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          const edit = mentionEdit.current
          if (
            edit &&
            (e.metaKey || e.ctrlKey) &&
            e.key.toLowerCase() === 'z' &&
            e.shiftKey === edit.redo &&
            text === edit.text &&
            e.currentTarget.contains(edit.range.commonAncestorContainer)
          ) {
            e.preventDefault()
            replaceMention(edit.range, edit.restore, !edit.redo)
          } else if (query && e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setQuery(undefined)
          } else if (options.length && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
            e.preventDefault()
            const next = (highlight + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length
            setHighlight(next)
            e.currentTarget.parentElement
              ?.querySelectorAll('[role=option]')
              [next]?.scrollIntoView({ block: 'nearest' })
          } else if (options[highlight] && ['Enter', 'Tab'].includes(e.key)) {
            e.preventDefault()
            insert(options[highlight])
          }
        }}
      />
      {preview && assets[preview] && (
        <img className="nl-tip" src={assets[preview].thumb} alt={assets[preview].name} />
      )}
      {missing && (
        <small className="nl-alert">
          {t('참조 이미지의 연결을 확인하세요.', 'Check the links to your reference images.')}
        </small>
      )}
      <div className="nl-inline-tools">
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={startMention}
          title={t('이미지 멘션', 'Mention an image')}
          aria-label={t('이미지 멘션', 'Mention an image')}
        >
          <AtSign size={15} />
        </button>
        <button onClick={() => library(id)} title={t('레퍼런스 추가', 'Add reference')}>
          <Plus size={14} />
          {t('레퍼런스', 'Reference')}
        </button>
        {!prompt && text && (
          <button
            onClick={() => extractPrompt(id)}
            title={t('독립 Prompt로 꺼내기', 'Extract as a Prompt node')}
            aria-label={t('독립 Prompt로 꺼내기', 'Extract as a Prompt node')}
          >
            <FileOutput size={15} />
          </button>
        )}
      </div>
      {query && (
        <div className="nl-options nowheel" role="listbox" aria-label={t('이미지 멘션', 'Mention an image')}>
          {options.map((node, index) => {
            const asset = assets[imageId(node) ?? '']
            return (
              <button
                key={node.id}
                role="option"
                aria-selected={highlight === index}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(node)}
                onMouseEnter={() => setHighlight(index)}
              >
                {asset && <img src={asset.thumb} alt="" />}
                <span>{node.data.title}</span>
                <small>{node.data.role}</small>
                {connected.has(node.id) && <Link2 size={14} />}
              </button>
            )
          })}
          {!options.length && (
            <button onMouseDown={(e) => e.preventDefault()} onClick={() => library(id)}>
              <Plus size={14} />
              {t('라이브러리에서 추가', 'Add from library')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
