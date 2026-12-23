import { useRef, useState } from 'react'
import {
  Check,
  Clapperboard,
  Download,
  FileImage,
  FileUp,
  Files,
  Search,
  Trash2,
  X,
  FolderOpen,
  Layers3,
  FilePlus2,
  Image as ImageIcon,
} from 'lucide-react'
import { t } from '../../shared/i18n'
import { searchText } from '../../shared/search'
import { api, msg } from '../api'
import { availableCanvasName } from '../../shared/canvas'
import { copyGraph, empty, selection, subset } from '../canvas/graph'
import type { Workspace, Canvas, Graph, Template } from '../../shared/model'
import { campaignGraph } from '../campaign/graph'
import { Dialog, type PanelProps } from './Dialogs'

export type CanvasFileState = 'opening' | 'downloading' | 'saving' | { error: string }

export function Canvases({
  close,
  workspace: w,
  open,
  isBusy,
  remove,
  rename,
  insert,
  insertCampaign,
  director,
  review,
  example,
  fileState,
  transfer,
  feedback,
}: {
  workspace: Workspace
  open: (c: Canvas, add?: boolean) => void
  isBusy: (id: string) => boolean
  remove: (id: string) => void
  rename: (name: string) => void
  insert: (t: Template) => void
  insertCampaign: (graph: Graph) => void
  director: () => void
  review: () => void
  example: () => void
  fileState?: CanvasFileState
  transfer: (file?: File) => void
} & PanelProps) {
  const current = w.canvases.find((c) => c.id === w.active)!
  const [name, setName] = useState(current.name)
  const [create, setCreate] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const pending = typeof fileState === 'string'
  const [query, setQuery] = useState('')
  const [previous, setPrevious] = useState<Canvas[]>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  function deleteButton(c: Canvas) {
    const label = t('캔버스 삭제', 'Delete canvas')
    const reason = pending
      ? t('파일 전송이 끝난 뒤 삭제할 수 있습니다.', 'Wait for the file transfer to finish before deleting.')
      : isBusy(c.id)
        ? t('실행이 끝나거나 중단된 뒤 삭제할 수 있습니다.', 'Stop the run or wait for it to finish.')
        : ''
    return (
      <button
        className="delete-canvas"
        title={reason || label}
        aria-label={label}
        aria-description={reason ? `${c.name}. ${reason}` : c.name}
        disabled={!!reason}
        onClick={() => {
          const message = t(
            `‘${c.name}’ 캔버스를 삭제할까요?\n이 작업은 되돌릴 수 없습니다. 라이브러리 이미지, 생성 기록과 저장한 버전은 유지됩니다.`,
            `Delete canvas “${c.name}”?\nThis cannot be undone. Library images, run history, and saved versions will be kept.`,
          )
          const lastNotice =
            w.canvases.length === 1
              ? t(
                  '\n마지막 캔버스를 삭제하면 새 빈 캔버스가 열립니다.',
                  '\nDeleting the last canvas opens a new blank canvas.',
                )
              : ''
          if (window.confirm(message + lastNotice)) remove(c.id)
        }}
      >
        <Trash2 />
      </button>
    )
  }
  async function showPrevious() {
    setLoading(true)
    setError('')
    try {
      const snapshot = await api.previous()
      setPrevious(snapshot?.canvases ?? [])
    } catch (e) {
      setError(msg(e))
    } finally {
      setLoading(false)
    }
  }
  const term = searchText(query.trim())
  const canvases = w.canvases.filter((c) => searchText(c.project + ' ' + c.name).includes(term))
  const templates = w.templates.filter((template) => searchText(template.name).includes(term))
  const searchLabel = t('캔버스, 템플릿 검색', 'Search canvases and templates')
  const trimmed = name.trim()
  const changed = trimmed !== current.name
  const canSubmit = trimmed !== '' && (create || changed)
  if (fileState === 'saving') {
    return (
      <Dialog title={t('캔버스 관리', 'Manage canvases')} close={close} feedback={feedback} locked>
        <p role="status">{t('캔버스를 저장하는 중…', 'Saving the canvas…')}</p>
      </Dialog>
    )
  }
  return (
    <Dialog title={t('캔버스 관리', 'Manage canvases')} close={close} feedback={feedback}>
      <form
        className="stack canvas-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!canSubmit) return
          if (create) open(empty('', trimmed), true)
          else rename(trimmed)
        }}
      >
        <label>
          {t('캔버스 이름', 'Canvas name')}
          <input
            ref={nameInput}
            value={name}
            required
            onChange={(e) => setName(e.target.value)}
            placeholder={t('새 캔버스 이름', 'New canvas name')}
          />
        </label>
        <div className="row">
          <button className={create || changed ? 'solid' : undefined} disabled={!canSubmit}>
            <Check />
            {create ? t('만들기', 'Create') : t('변경 저장', 'Save changes')}
          </button>
          <button
            type="button"
            className={!create && !changed ? 'solid' : undefined}
            onClick={() => {
              if (!create) nameInput.current?.focus()
              setCreate(!create)
              setName(create ? current.name : '')
            }}
          >
            <FilePlus2 />
            {create ? t('취소', 'Cancel') : t('새 캔버스', 'New canvas')}
          </button>
        </div>
      </form>
      <div className="canvas-file">
        <div className="row">
          <button disabled={pending} onClick={() => transfer()}>
            <Download />
            {t('캔버스 다운로드', 'Download canvas')}
          </button>
          <button disabled={pending} onClick={() => fileInput.current?.click()}>
            <FileUp />
            {t('캔버스 파일 열기', 'Open canvas file')}
          </button>
          <input
            ref={fileInput}
            type="file"
            hidden
            accept=".nodeloom"
            disabled={pending}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) transfer(file)
            }}
          />
        </div>
        <p>
          {t(
            '프롬프트와 이미지 원본이 담긴 .nodeloom 파일을 새 캔버스로 엽니다.',
            '.nodeloom files open as new canvases with the original images and prompts.',
          )}
        </p>
        {pending && (
          <p role="status">
            {fileState === 'opening'
              ? t('캔버스 파일을 여는 중…', 'Opening canvas file…')
              : t('캔버스 파일을 준비하는 중…', 'Preparing canvas file…')}
          </p>
        )}
        {fileState && !pending && <p role="alert">{fileState.error}</p>}
      </div>
      <div className="search canvas-search">
        <Search />
        <input
          type="search"
          ref={searchInput}
          data-initial-focus
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <button
            aria-label={t('검색 지우기', 'Clear search')}
            onClick={() => {
              setQuery('')
              searchInput.current?.focus()
            }}
          >
            <X />
          </button>
        )}
      </div>
      {!term && (
        <div className="ad-launch">
          <button onClick={director}>
            <Clapperboard />
            {t('광고 디렉터', 'Ad director')}
          </button>
          <button onClick={review}>
            <FileImage />
            {t('광고 검수 및 내보내기', 'Ad review and export')}
          </button>
          <button onClick={() => insertCampaign(campaignGraph())}>
            <Layers3 />
            {t('인플루언서 광고 템플릿 삽입', 'Insert influencer ad template')}
          </button>
        </div>
      )}
      {!canvases.length && !templates.length && (
        <p role="status">{t('검색 결과가 없습니다.', 'No results found.')}</p>
      )}
      {canvases.length > 0 && (
        <h3>
          {t('캔버스', 'Canvases')} · {canvases.length}
        </h3>
      )}
      {canvases.map((c) => (
        <div className="listitem canvas-item" key={c.id}>
          <button
            className={w.active === c.id ? 'current' : ''}
            aria-current={w.active === c.id ? 'page' : undefined}
            onClick={() => open(c)}
          >
            <FolderOpen />
            <span>{c.name}</span>
            {w.active === c.id && <Check />}
          </button>
          <button
            title={t('캔버스 복제', 'Duplicate canvas')}
            aria-label={t('캔버스 복제', 'Duplicate canvas')}
            onClick={() => {
              const copyName = availableCanvasName(w.canvases, c.name + t(' 복사본', ' copy'))
              open({ ...empty(c.project, copyName), ...copyGraph(c) }, true)
            }}
          >
            <Files />
          </button>
          {deleteButton(c)}
        </div>
      ))}
      {templates.length > 0 && (
        <>
          <h3>{t('템플릿 삽입', 'Insert template')}</h3>
          {templates.map((template) => (
            <div key={template.id} className="listitem">
              <button onClick={() => insert(template)}>
                <Layers3 />
                {template.name} · {template.nodes.length}
                {t('개 노드', template.nodes.length === 1 ? ' node' : ' nodes')}
              </button>
            </div>
          ))}
        </>
      )}
      {!term && (
        <button className="canvas-example" onClick={example}>
          <ImageIcon />
          {t('예제 캔버스 추가', 'Add sample canvas')}
        </button>
      )}
      {!term && api.hasPrevious() && (
        <>
          <h3>{t('이전 작업공간', 'Previous workspace')}</h3>
          <p>
            {t(
              '이전 저장 방식의 캔버스를 복사본으로 열 수 있습니다.',
              'Open a copy of a canvas saved in the previous format.',
            )}
          </p>
          <div className="row">
            {!previous && (
              <button disabled={loading} onClick={showPrevious}>
                {t('이전 캔버스 보기', 'Show previous canvases')}
              </button>
            )}
            <a href="/api/workspace/previous" download>
              {t('이전 문서 다운로드', 'Download previous document')}
            </a>
          </div>
          {error && <p role="alert">{error}</p>}
          {previous?.map((c) => (
            <div key={c.id} className="listitem">
              <button
                onClick={() => {
                  const name = availableCanvasName(w.canvases, c.name + t(' 복사본', ' copy'))
                  open({ ...empty(c.project, name), ...copyGraph(c), viewport: c.viewport }, true)
                }}
              >
                <Files />
                {c.name}
              </button>
            </div>
          ))}
        </>
      )}
    </Dialog>
  )
}
export function SaveTemplate({
  canvas,
  submit,
  close,
  feedback,
}: { canvas: Canvas; submit: (name: string, graph: Graph) => void } & PanelProps) {
  const [source] = useState(() => {
    const selected = selection(canvas)
    return subset(canvas, selected.length ? selected : canvas.nodes)
  })
  const count = source.nodes.length
  const [name, setName] = useState(''),
    [refs, setIncludeRefs] = useState(true)
  return (
    <Dialog title={t('Flow 템플릿 저장', 'Save flow template')} close={close} feedback={feedback}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) submit(name.trim(), copyGraph(source, undefined, true, refs))
        }}
      >
        <p>
          {t(
            `선택한 노드가 있으면 선택 영역을, 없으면 전체 캔버스를 저장합니다. 노드 ${count}개와 내부 연결을 포함하고 생성 이력은 제외합니다.`,
            `Save the selection or the entire canvas if nothing is selected. The template includes ${count} ${count === 1 ? 'node' : 'nodes'} and their connections. It excludes run history.`,
          )}
        </p>
        <input
          data-initial-focus
          required
          placeholder={t('템플릿 이름', 'Template name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label className="row">
          <input type="checkbox" checked={refs} onChange={(e) => setIncludeRefs(e.target.checked)} />
          {t('참조 이미지 포함', 'Include reference images')}
        </label>
        <button className="solid">{t('저장', 'Save')}</button>
      </form>
    </Dialog>
  )
}
