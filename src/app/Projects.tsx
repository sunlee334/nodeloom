import { useRef, useState } from 'react'
import {
  Check,
  Clapperboard,
  FileImage,
  Files,
  Search,
  X,
  FolderOpen,
  Layers3,
  FilePlus2,
  Image as ImageIcon,
} from 'lucide-react'
import { t } from '../../shared/i18n'
import { copyGraph, empty } from '../canvas/graph'
import type { Workspace, Canvas, Graph, Template } from '../../shared/model'
import { campaignGraph } from '../campaign/graph'
import { Dialog, type Close, type PanelProps } from './Dialogs'

export function Projects({
  close,
  workspace: w,
  open,
  rename,
  insert,
  insertCampaign,
  director,
  review,
  example,
  feedback,
}: {
  workspace: Workspace
  open: (c: Canvas, add?: boolean) => void
  rename: (project: string, name: string) => void
  insert: (t: Template) => void
  insertCampaign: (graph: Graph) => void
  director: () => void
  review: () => void
  example: () => void
} & PanelProps) {
  const current = w.canvases.find((c) => c.id === w.active)!
  const [project, setProject] = useState(current.project),
    [name, setName] = useState(current.name)
  const [create, setCreate] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const canvases = w.canvases.filter((c) => (c.project + ' ' + c.name).toLowerCase().includes(term))
  const templates = w.templates.filter((template) => template.name.toLowerCase().includes(term))
  const searchLabel = t('프로젝트, Canvas, 템플릿 검색', 'Search projects, canvases, and templates')
  const valid = Boolean(name.trim() && project.trim())
  const changed = name.trim() !== current.name || project.trim() !== current.project
  return (
    <Dialog title={t('프로젝트와 Canvas', 'Projects and canvases')} close={close} feedback={feedback}>
      <form
        className="stack project-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid || (!create && !changed)) return
          if (create) open(empty(project.trim(), name.trim()), true)
          else rename(project.trim(), name.trim())
        }}
      >
        <label>
          {t('프로젝트', 'Project')}
          <input
            list="project-choices"
            required
            value={project}
            onChange={(e) => setProject(e.target.value)}
            placeholder={t('기존 또는 새 프로젝트 이름', 'Existing or new project name')}
          />
        </label>
        <datalist id="project-choices">
          {[...new Set(w.canvases.map((c) => c.project))].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </datalist>
        <label>
          {t('Canvas 이름', 'Canvas name')}
          <input
            ref={nameInput}
            value={name}
            required
            onChange={(e) => setName(e.target.value)}
            placeholder={t('새 Canvas 이름', 'New canvas name')}
          />
        </label>
        <div className="row">
          <button
            className={create || changed ? 'solid' : undefined}
            disabled={!valid || (!create && !changed)}
          >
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
              setProject(current.project)
            }}
          >
            <FilePlus2 />
            {create ? t('취소', 'Cancel') : t('새 Canvas', 'New canvas')}
          </button>
        </div>
      </form>
      <div className="search project-search">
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
          {t('Canvas', 'Canvases')} · {canvases.length}
        </h3>
      )}
      {canvases.map((c) => (
        <div className="listitem project-item" key={c.id}>
          <button
            className={w.active === c.id ? 'current' : ''}
            aria-current={w.active === c.id ? 'page' : undefined}
            onClick={() => open(c)}
          >
            <FolderOpen />
            <span>
              <small>{c.project}</small>
              {c.name}
            </span>
            {w.active === c.id && <Check />}
          </button>
          <button
            title={t('Canvas 복제', 'Duplicate canvas')}
            aria-label={t('Canvas 복제', 'Duplicate canvas')}
            onClick={() => {
              open({ ...empty(c.project, c.name + t(' 복사본', ' copy')), ...copyGraph(c) }, true)
            }}
          >
            <Files />
          </button>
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
        <button className="project-example" onClick={example}>
          <ImageIcon />
          {t('예제 Canvas 추가', 'Add sample canvas')}
        </button>
      )}
    </Dialog>
  )
}
export function SaveTemplate({
  count,
  submit,
  close,
}: { count: number; submit: (name: string, refs: boolean) => void } & Close) {
  const [name, setName] = useState(''),
    [refs, setIncludeRefs] = useState(true)
  return (
    <Dialog title={t('Flow 템플릿 저장', 'Save flow template')} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) submit(name.trim(), refs)
        }}
      >
        <p>
          {t(
            `선택한 노드가 있으면 선택 영역을, 없으면 전체 Canvas를 저장합니다. 노드 ${count}개와 내부 연결을 포함하고 생성 이력은 제외합니다.`,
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
