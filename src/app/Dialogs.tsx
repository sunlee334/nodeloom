import { useEffect, useState, type ReactNode } from 'react'
import {
  X,
  Check,
  Files,
  Plus,
  Download,
  Search,
  Star,
  Upload,
  FolderOpen,
  Layers3,
  FilePlus2,
  Clock,
  KeyRound,
  RefreshCw,
  Image as ImageIcon,
} from 'lucide-react'
import { api, download, usd, msg, type Usage } from '../api'
import { language, t } from '../../shared/i18n'
import { serverMessage } from '../serverMessage'
import { copyGraph, empty } from '../canvas/graph'
import type { Workspace, Asset, Canvas, Status, Template, Block, GPTDefaults } from '../../shared/model'
import { ImageGrid, smallThumb } from './ImageGrid'
import { useLibrary } from './LibraryGrid'
import { GPTPicker, effortLabel } from './GPTPicker'

type Close = { close: () => void }
function showModal(dialog: HTMLElement | null) {
  if (!(dialog instanceof HTMLDialogElement)) return
  dialog.showModal()
  return () => dialog.close()
}
export function Dialog({
  title,
  close,
  children,
  wide = false,
  modal = false,
}: { title: string; children: ReactNode; wide?: boolean; modal?: boolean } & Close) {
  const Layer = modal ? 'dialog' : 'div'
  return (
    <Layer
      className="shade"
      ref={showModal}
      role="dialog"
      aria-label={title}
      onCancel={close}
      onKeyDown={modal ? (e) => e.stopPropagation() : undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className={'dialog' + (wide ? ' wide' : '')}>
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label={t('닫기', 'Close')} onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </Layer>
  )
}
type SettingsProps = Close & {
  status: Status
  canvas: Canvas
  defaults?: GPTDefaults
  setDefaults: (next: GPTDefaults) => void
  refresh: () => void
}

export function Settings({ close, status, canvas, defaults, setDefaults, refresh }: SettingsProps) {
  if (status.chatgpt) {
    const { models, error } = status.chatgpt
    const connected = !!models.length && !error
    return (
      <Dialog title={t('ChatGPT 설정', 'ChatGPT settings')} modal close={close}>
        <div className="gpt-settings">
          <div className="row">
            <span className="gpt-connection" data-connected={connected} role="status">
              {connected
                ? t('ChatGPT 구독 연결됨', 'ChatGPT subscription connected')
                : t('ChatGPT 연결 확인 필요', 'Check your ChatGPT connection')}
            </span>
            <button onClick={refresh}>
              <RefreshCw />
              {t('모델 새로고침', 'Refresh models')}
            </button>
          </div>
          {!connected && (
            <div className="gpt-error">
              {error ? serverMessage(error) : t('사용 가능한 모델이 없습니다.', 'No models available.')}
              {status.chatgpt.connection === 'docker' ? (
                <p>
                  {t(
                    'Docker 연결 서비스에서 ChatGPT 기기 로그인을 완료한 후 모델을 새로고침하세요.',
                    'Complete device sign-in on the Docker service, then refresh the models.',
                  )}
                </p>
              ) : (
                <p>
                  {t('Mac 터미널에서 ', 'In Terminal on your Mac, run ')}
                  <code>codex login</code>
                  {t(
                    '으로 ChatGPT에 로그인한 뒤 프로젝트 폴더에서 ',
                    ' to sign in with ChatGPT. In the project folder, run ',
                  )}
                  <code>npm run chatgpt</code>
                  {t('를 실행하고 모델을 새로고침하세요.', ', then refresh the models.')}
                </p>
              )}
            </div>
          )}
          <p>
            {t(
              '모든 Canvas에 적용합니다. 노드에서 ‘기본’을 선택하면 이 설정을 따릅니다.',
              'These settings apply to all canvases. Choose “Default” on a node to use them.',
            )}
          </p>
          <h3>{t('이미지 생성 및 편집', 'Image generation and editing')}</h3>
          <GPTPicker
            label={t('이미지 기본', 'Default image')}
            models={models}
            choice={defaults?.image}
            onChange={(image) => setDefaults({ ...defaults, image })}
          />
          <p>
            {t(
              '선택한 GPT가 내장 이미지 도구를 사용합니다. 요청한 비율과 품질은 결과와 다를 수 있습니다.',
              'The selected GPT uses the built-in image tool. Aspect ratio and quality may vary.',
            )}
          </p>
          <h3>{t('AI Assistant 및 이미지 분석', 'AI Assistant and image analysis')}</h3>
          <GPTPicker
            label={t('텍스트 기본', 'Default text')}
            models={models}
            choice={defaults?.text}
            onChange={(text) => setDefaults({ ...defaults, text })}
          />
          <p>
            {t(
              '추론 강도(Effort)를 높이면 응답 시간이 길어질 수 있습니다.',
              'Higher reasoning effort can take longer.',
            )}
          </p>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog title={t('설정 및 사용량', 'Settings and usage')} close={close}>
      <div className="statusline">
        <KeyRound />
        OpenAI <b>{status.key ? t('API 키 설정됨', 'API key set') : t('API 키 필요', 'API key required')}</b>
      </div>
      {!status.key && (
        <p>
          {t('프로젝트 폴더의 ', 'In the project’s ')}
          <code>.env</code>
          {t('에 ', ' file, set ')}
          <code>OPENAI_API_KEY</code>
          {t(
            '를 설정한 뒤 서버를 다시 시작하세요. 키가 없어도 가져오기, 편집, 비교, 로컬 확대와 다운로드를 사용할 수 있습니다.',
            ', then restart the server. Import, editing, comparison, local upscaling and downloads work without a key.',
          )}
        </p>
      )}
      <p>
        {t(
          '이미지 생성과 분석, AI Assistant 실행 시 해당 프롬프트와 연결된 이미지가 OpenAI로 전송됩니다. API 비용은 계정의 크레딧과 결제 설정을 따릅니다.',
          'Image generation, analysis and AI Assistant send your prompt and linked images to OpenAI. API charges depend on your credits and billing settings.',
        )}
      </p>
      <div className="stats">
        <div>
          {t('현재 Canvas', 'Current canvas')}
          <b>{usd(status.costs[canvas.id] ?? 0)}</b>
        </div>
        <div>
          {t('이번 달 전체', 'This month')}
          <b>{usd(status.month)}</b>
        </div>
      </div>
      <p>
        {t(
          'Nodeloom에서 기록한 사용량 기준의 추정치입니다. 잔여 크레딧은 ',
          'Nodeloom estimates these costs using recorded usage. Check your remaining credits ',
        )}
        <a
          href="https://platform.openai.com/settings/organization/billing/credit-grants"
          target="_blank"
          rel="noreferrer"
        >
          {t('OpenAI에서 확인', 'at OpenAI')}
        </a>
        {t('하세요.', '.')}
      </p>
      <p>
        {t('이미지', 'Images')}　{status.imageModel}
        <br />
        {t('텍스트', 'Text')}　{status.textModel}
        <br />
        {t('Upscaler　ESRGAN Slim · 로컬 2×', 'Upscaler　ESRGAN Slim · Local 2×')}
      </p>
    </Dialog>
  )
}
export function Projects({
  close,
  workspace: w,
  open,
  rename,
  insert,
  example,
}: {
  workspace: Workspace
  open: (c: Canvas, add?: boolean) => void
  rename: (project: string, name: string) => void
  insert: (t: Template) => void
  example: () => void
} & Close) {
  const current = w.canvases.find((c) => c.id === w.active)!
  const [project, setProject] = useState(current.project),
    [name, setName] = useState(current.name)
  const [create, setCreate] = useState(false)
  return (
    <Dialog title={t('프로젝트와 Canvas', 'Projects and canvases')} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim() || !project.trim()) return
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
            value={name}
            required
            onChange={(e) => setName(e.target.value)}
            placeholder={t('새 Canvas 이름', 'New canvas name')}
          />
        </label>
        <div className="row">
          <button className="solid">
            <Check />
            {create ? t('만들기', 'Create') : t('변경 저장', 'Save changes')}
          </button>
          <button
            type="button"
            onClick={() => {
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
      <h3>{t('모든 Canvas', 'All canvases')}</h3>
      {w.canvases.map((c) => (
        <div className="listitem" key={c.id}>
          <button className={w.active === c.id ? 'current' : ''} onClick={() => open(c)}>
            <FolderOpen />
            {c.project} / {c.name}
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
      <button onClick={example}>
        <ImageIcon />
        {t('예제 Canvas 추가', 'Add sample canvas')}
      </button>
      {w.templates.length > 0 && (
        <>
          <h3>{t('템플릿 삽입', 'Insert template')}</h3>
          {w.templates.map((template) => (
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
          autoFocus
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
type LibraryProps = {
  paged?: boolean
  assets: Asset[]
  pick: (a: Asset) => void
  files: (list: File[]) => void
  preview: (id: string) => void
  update: (a: Asset) => void
  target?: string
  toast: (s: string) => void
}
export function Library({
  paged = false,
  assets,
  pick,
  files,
  preview,
  update,
  target,
  toast,
  close,
}: LibraryProps & Close) {
  const [search, setSearch] = useState(''),
    [filter, set] = useState('all'),
    [selected, setSelected] = useState<Asset>()
  const filters = {
    all: t('전체', 'All'),
    favorites: t('즐겨찾기', 'Favorites'),
    generated: t('생성 결과', 'Generated'),
    samples: t('예제', 'Samples'),
  }
  const item = paged ? selected : assets.find((a) => a.id === selected?.id)
  const library = useLibrary(assets, paged, search, filter)
  async function save(a: Asset, v: Partial<Asset>) {
    try {
      const updated = await api.edit(a.id, v)
      library.replace(updated)
      setSelected((previous) => (previous?.id === updated.id ? updated : previous))
      update(updated)
    } catch (e) {
      toast(msg(e))
      return false
    }
    return true
  }
  return (
    <Dialog
      title={target ? t('레퍼런스 선택', 'Choose a reference') : t('이미지 라이브러리', 'Image library')}
      close={close}
      wide
    >
      <div className="row">
        <label className="search">
          <Search />
          <input
            placeholder={t('이름, 폴더, 태그 검색', 'Search names, folders, tags')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="solid upload">
          <Upload />
          {t('가져오기', 'Import')}
          <input
            type="file"
            accept="image/*"
            hidden
            multiple={!target}
            onChange={(e) => files(Array.from(e.target.files || []))}
          />
        </label>
      </div>
      <div className="row tabs">
        {Object.entries(filters).map(([f, label]) => (
          <button key={f} className={f === filter ? 'current' : ''} onClick={() => set(f)}>
            {label}
          </button>
        ))}
      </div>
      <ImageGrid
        className="assets"
        key={library.query}
        items={library.items}
        total={library.total}
        onEnd={library.onEnd}
      >
        {(a) => (
          <div key={a.id} className={item?.id === a.id ? 'picked' : ''}>
            <button
              className="photo"
              draggable
              onDragStart={(e) => {
                if (paged) update(a)
                e.dataTransfer.setData('application/nodeloom-asset', a.id)
                setTimeout(close, 40)
              }}
              onClick={() => {
                if (paged) update(a)
                setSelected(a)
              }}
              onDoubleClick={() => pick(a)}
            >
              <img draggable={false} src={smallThumb(a)} alt={a.name} decoding="async" />
              <span>{a.name}</span>
            </button>
            <button
              className="heart"
              title={t('즐겨찾기', 'Favorite')}
              onClick={() => save(a, { favorite: !a.favorite })}
            >
              <Star fill={a.favorite ? '#ffdc87' : 'none'} />
            </button>
          </div>
        )}
      </ImageGrid>
      {library.error ? (
        <p role="alert">
          {library.error}
          <button onClick={library.retry}>{t('다시 시도', 'Retry')}</button>
        </p>
      ) : library.loading ? (
        <p role="status">{t('이미지 불러오는 중…', 'Loading images…')}</p>
      ) : (
        !library.items.length && <p>{t('표시할 이미지가 없습니다.', 'No images to show.')}</p>
      )}
      {item ? (
        <section className="assetbottom" key={item.id}>
          <p>
            {item.name} · {item.width} × {item.height}　{item.model}　
            {item.settings &&
              [
                item.settings.ratio,
                item.settings.quality,
                item.settings.count + t('장', item.settings.count === 1 ? ' image' : ' images'),
              ].join(' · ')}
            　{item.cost != null ? t('요청 비용 ', 'Request cost ') + usd(item.cost) : ''}
          </p>
          {item.prompt && <p className="clip-text">{item.prompt}</p>}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              const d = new FormData(e.currentTarget)
              void save(item, {
                folder: String(d.get('folder')),
                tags: String(d.get('tags'))
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean),
              }).then((ok) => {
                if (ok) toast(t('분류 저장 완료', 'Folder and tags saved'))
              })
            }}
          >
            <input name="folder" placeholder={t('폴더 이름', 'Folder name')} defaultValue={item.folder} />
            <input
              name="tags"
              placeholder={t('태그, 쉼표로 구분', 'Comma-separated tags')}
              defaultValue={item.tags.join(', ')}
            />
            <button>{t('저장', 'Save')}</button>
          </form>
          <div className="row">
            <button className="solid" onClick={() => pick(item)}>
              <Plus />
              {target
                ? t('선택한 노드에 연결', 'Connect to selected node')
                : t('Canvas에 추가', 'Add to canvas')}
            </button>
            <button onClick={() => preview(item.id)}>{t('원본 보기', 'View original')}</button>
            <button title={t('다운로드', 'Download')} onClick={() => download(item.id)}>
              <Download />
            </button>
          </div>
        </section>
      ) : (
        <p>
          {t(
            '이미지를 선택하거나 Canvas로 드래그하세요. 더블클릭하면 바로 추가됩니다.',
            'Select an image or drag it onto the canvas. Double-click to add it.',
          )}
        </p>
      )}
    </Dialog>
  )
}
export function Inspector({
  node,
  canvas,
  compiled,
  move,
  unlink,
  close,
}: {
  node: Block
  canvas: Canvas
  compiled: { images: string[]; text: string }
  move: (id: string, dir: number) => void
  unlink: (id: string) => void
} & Close) {
  const [rows, setRows] = useState<Usage[]>([])
  const links = canvas.edges.filter((e) => e.target === node.id)
  useEffect(() => {
    let current = true
    setRows([])
    api
      .usage(canvas.id, node.id)
      .then((records) => {
        if (current) setRows(records)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [canvas.id, node.id, node.data.signature, node.data.history])
  return (
    <aside className="inspector">
      <header>
        <h2>{node.data.title}</h2>
        <button className="icon" aria-label={t('닫기', 'Close')} onClick={close}>
          <X />
        </button>
      </header>
      <h3>
        {t('입력 연결', 'Inputs')} · {links.length}
      </h3>
      {links.map((e, i) => (
        <div key={e.id} className="listitem">
          <span>{canvas.nodes.find((n) => n.id === e.source)?.data.title}</span>
          <button disabled={!i} title={t('앞으로', 'Move up')} onClick={() => move(e.id, -1)}>
            ↑
          </button>
          <button
            disabled={i === links.length - 1}
            title={t('뒤로', 'Move down')}
            onClick={() => move(e.id, 1)}
          >
            ↓
          </button>
          <button title={t('연결 해제', 'Disconnect')} onClick={() => unlink(e.id)}>
            <X />
          </button>
        </div>
      ))}
      {compiled.text && (
        <>
          <h3>{t('최종 프롬프트', 'Final prompt')}</h3>
          <p className="compiled">{compiled.text}</p>
        </>
      )}
      <h3>
        <Clock size={14} /> {t('실행 이력', 'Run history')} · {rows.length}
      </h3>
      {rows.map((r) => (
        <details key={r.id}>
          <summary>
            {new Date(r.created).toLocaleString(language())} ·{' '}
            {r.effort ? t('ChatGPT 구독', 'ChatGPT subscription') : usd(r.cost)}
          </summary>
          <p>
            {r.model}
            {r.effort && t(' · 추론 강도 ', ' · Reasoning effort ') + effortLabel(r.effort)}
          </p>
          <p>{r.prompt}</p>
          <pre>{JSON.stringify(r.usage, null, 2)}</pre>
        </details>
      ))}
      {!rows.length && <p>{t('기록된 실행이 없습니다.', 'No runs recorded.')}</p>}
    </aside>
  )
}
