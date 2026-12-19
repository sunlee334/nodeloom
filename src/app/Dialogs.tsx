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
  Image as ImageIcon,
} from 'lucide-react'
import { api, download, usd, msg, type Usage } from '../api'
import { copyGraph, empty } from '../canvas/graph'
import type { Workspace, Asset, Canvas, Status, Template, Block } from '../../shared/model'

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
          <button className="icon" aria-label="닫기" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </Layer>
  )
}
export function Settings({ close, status, canvas }: { status: Status; canvas: Canvas } & Close) {
  return (
    <Dialog title="설정 및 사용량" close={close}>
      <div className="statusline">
        <KeyRound />
        OpenAI <b>{status.key ? 'API 키 설정됨' : 'API 키 필요'}</b>
      </div>
      {!status.key && (
        <p>
          프로젝트 폴더의 <code>.env</code>에 <code>OPENAI_API_KEY</code>를 설정한 뒤 서버를 다시 시작하세요.
          키가 없어도 가져오기, 편집, 비교, 로컬 확대와 다운로드를 사용할 수 있습니다.
        </p>
      )}
      <p>
        이미지 생성과 분석, AI Assistant 실행 시 해당 프롬프트와 연결된 이미지가 OpenAI로 전송됩니다. API
        비용은 계정의 크레딧과 결제 설정을 따릅니다.
      </p>
      <div className="stats">
        <div>
          현재 Canvas<b>{usd(status.costs[canvas.id] ?? 0)}</b>
        </div>
        <div>
          이번 달 전체<b>{usd(status.month)}</b>
        </div>
      </div>
      <p>
        Nodeloom에서 기록한 사용량 기준의 추정치입니다. 잔여 크레딧은{' '}
        <a
          href="https://platform.openai.com/settings/organization/billing/credit-grants"
          target="_blank"
          rel="noreferrer"
        >
          OpenAI에서 확인
        </a>
        하세요.
      </p>
      <p>
        이미지　{status.imageModel}
        <br />
        텍스트　{status.textModel}
        <br />
        Upscaler　ESRGAN Slim · 로컬 2×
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
    <Dialog title="프로젝트와 Canvas" close={close}>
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
          프로젝트
          <input
            list="project-choices"
            required
            value={project}
            onChange={(e) => setProject(e.target.value)}
            placeholder="기존 또는 새 프로젝트 이름"
          />
        </label>
        <datalist id="project-choices">
          {[...new Set(w.canvases.map((c) => c.project))].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </datalist>
        <label>
          Canvas 이름
          <input
            value={name}
            required
            onChange={(e) => setName(e.target.value)}
            placeholder="새 Canvas 이름"
          />
        </label>
        <div className="row">
          <button className="solid">
            <Check />
            {create ? '만들기' : '변경 저장'}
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
            {create ? '취소' : '새 Canvas'}
          </button>
        </div>
      </form>
      <h3>모든 Canvas</h3>
      {w.canvases.map((c) => (
        <div className="listitem" key={c.id}>
          <button className={w.active === c.id ? 'current' : ''} onClick={() => open(c)}>
            <FolderOpen />
            {c.project} / {c.name}
          </button>
          <button
            title="Canvas 복제"
            aria-label="Canvas 복제"
            onClick={() => {
              open({ ...empty(c.project, c.name + ' 복사본'), ...copyGraph(c) }, true)
            }}
          >
            <Files />
          </button>
        </div>
      ))}
      <button onClick={example}>
        <ImageIcon />
        예제 Canvas 추가
      </button>
      {w.templates.length > 0 && (
        <>
          <h3>템플릿 삽입</h3>
          {w.templates.map((t) => (
            <div key={t.id} className="listitem">
              <button onClick={() => insert(t)}>
                <Layers3 />
                {t.name} · {t.nodes.length}개 노드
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
    <Dialog title="Flow 템플릿 저장" close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) submit(name.trim(), refs)
        }}
      >
        <p>
          선택한 노드가 있으면 선택 영역을, 없으면 전체 Canvas를 저장합니다. 노드 {count}개와 내부 연결을
          포함하고 생성 이력은 제외합니다.
        </p>
        <input
          autoFocus
          required
          placeholder="템플릿 이름"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label className="row">
          <input type="checkbox" checked={refs} onChange={(e) => setIncludeRefs(e.target.checked)} />
          참조 이미지 포함
        </label>
        <button className="solid">저장</button>
      </form>
    </Dialog>
  )
}
type LibraryProps = {
  assets: Asset[]
  pick: (a: Asset) => void
  files: (list: File[]) => void
  preview: (id: string) => void
  update: (a: Asset) => void
  target?: string
  toast: (s: string) => void
}
export function Library({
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
    [filter, set] = useState('전체'),
    [selected, setSelected] = useState('')
  const item = assets.find((a) => a.id === selected)
  const show = assets.filter(
    (a) =>
      (filter === '전체' ||
        (filter === '즐겨찾기' && a.favorite) ||
        (filter === '생성 결과' && a.model && !a.sample) ||
        (filter === '예제' && a.sample)) &&
      [a.name, a.folder, ...a.tags].join(' ').toLowerCase().includes(search.toLowerCase()),
  )
  async function save(a: Asset, v: Partial<Asset>) {
    try {
      update(await api.edit(a.id, v))
    } catch (e) {
      toast(msg(e))
      return false
    }
    return true
  }
  return (
    <Dialog title={target ? '레퍼런스 선택' : '이미지 라이브러리'} close={close} wide>
      <div className="row">
        <label className="search">
          <Search />
          <input
            placeholder="이름, 폴더, 태그 검색"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="solid upload">
          <Upload />
          가져오기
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
        {['전체', '즐겨찾기', '생성 결과', '예제'].map((f) => (
          <button key={f} className={f === filter ? 'current' : ''} onClick={() => set(f)}>
            {f}
          </button>
        ))}
      </div>
      <div className="assets">
        {show.map((a) => (
          <div key={a.id} className={item?.id === a.id ? 'picked' : ''}>
            <button
              className="photo"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/nodeloom-asset', a.id)
                setTimeout(close, 40)
              }}
              onClick={() => setSelected(a.id)}
              onDoubleClick={() => pick(a)}
            >
              <img draggable={false} src={a.thumb} alt={a.name} />
              <span>{a.name}</span>
            </button>
            <button className="heart" title="즐겨찾기" onClick={() => save(a, { favorite: !a.favorite })}>
              <Star fill={a.favorite ? '#ffdc87' : 'none'} />
            </button>
          </div>
        ))}
      </div>
      {!show.length && <p>표시할 이미지가 없습니다.</p>}
      {item ? (
        <section className="assetbottom" key={item.id}>
          <p>
            {item.name} · {item.width} × {item.height}　{item.model}　
            {item.settings &&
              [item.settings.ratio, item.settings.quality, item.settings.count + '장'].join(' · ')}
            　{item.cost != null ? '요청 비용 ' + usd(item.cost) : ''}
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
                if (ok) toast('분류 저장 완료')
              })
            }}
          >
            <input name="folder" placeholder="폴더 이름" defaultValue={item.folder} />
            <input name="tags" placeholder="태그, 쉼표로 구분" defaultValue={item.tags.join(', ')} />
            <button>저장</button>
          </form>
          <div className="row">
            <button className="solid" onClick={() => pick(item)}>
              <Plus />
              {target ? '선택한 노드에 연결' : 'Canvas에 추가'}
            </button>
            <button onClick={() => preview(item.id)}>원본 보기</button>
            <button title="다운로드" onClick={() => download(item.id)}>
              <Download />
            </button>
          </div>
        </section>
      ) : (
        <p>이미지를 선택하거나 Canvas로 드래그하세요. 더블클릭하면 바로 추가됩니다.</p>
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
        <button className="icon" aria-label="닫기" onClick={close}>
          <X />
        </button>
      </header>
      <h3>입력 연결 · {links.length}</h3>
      {links.map((e, i) => (
        <div key={e.id} className="listitem">
          <span>{canvas.nodes.find((n) => n.id === e.source)?.data.title}</span>
          <button disabled={!i} title="앞으로" onClick={() => move(e.id, -1)}>
            ↑
          </button>
          <button disabled={i === links.length - 1} title="뒤로" onClick={() => move(e.id, 1)}>
            ↓
          </button>
          <button title="연결 해제" onClick={() => unlink(e.id)}>
            <X />
          </button>
        </div>
      ))}
      {compiled.text && (
        <>
          <h3>최종 프롬프트</h3>
          <p className="compiled">{compiled.text}</p>
        </>
      )}
      <h3>
        <Clock size={14} /> 실행 이력 · {rows.length}
      </h3>
      {rows.map((r) => (
        <details key={r.id}>
          <summary>
            {new Date(r.created).toLocaleString('ko-KR')} · {usd(r.cost)}
          </summary>
          <p>{r.model}</p>
          <p>{r.prompt}</p>
          <pre>{JSON.stringify(r.usage, null, 2)}</pre>
        </details>
      ))}
      {!rows.length && <p>기록된 실행이 없습니다.</p>}
    </aside>
  )
}
