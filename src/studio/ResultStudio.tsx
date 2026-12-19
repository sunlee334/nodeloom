import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  Columns2,
  Copy,
  Download,
  GitBranch,
  History,
  ImageOff,
  Images,
  Layers3,
  Plus,
  Search,
  SquareArrowOutUpRight,
  Star,
  Workflow,
  X,
} from 'lucide-react'
import { api, download, msg, uid, usd } from '../api'
import { ImageComparison } from '../canvas/blocks/Compare'
import type { CanvasVersion, HistoryIndex, Recipe, RunSnapshot, StudioProps } from '../../shared/history'
import type { Asset } from '../../shared/model'
import { latestInputNodes } from './recipes'
import './studio.css'

type Action = <T>(request: () => T | Promise<T>, accept?: (result: T) => void) => void
type BrowserProps = StudioProps & { index: HistoryIndex; act: Action }
const date = (time: number) =>
  new Date(time).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })

function catalog(recipes: Recipe[], assets: StudioProps['assets']) {
  const byOutput = new Map<string, Recipe>()
  const children = new Map<string, string[]>()
  for (const recipe of recipes) {
    for (const id of recipe.outputs) byOutput.set(id, recipe)
    for (const id of recipe.job.images) {
      const outputs = children.get(id) ?? []
      outputs.push(...recipe.outputs)
      children.set(id, outputs)
    }
  }
  const ids = new Set([...byOutput.keys(), ...children.keys(), ...Object.keys(assets)])
  return { items: [...ids].map((id) => assets[id]).filter(Boolean), byOutput, children }
}

export function ResultStudio(props: StudioProps) {
  const { initialTab, initialAssetId, close, assets, update } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const locked = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [index, setIndex] = useState<HistoryIndex>()
  const [tab, setTab] = useState(initialTab)
  const [selected, select] = useState(initialAssetId)
  const [source, setSource] = useState<string>()

  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  const load = useEffectEvent(async () => {
    const history = await api.history()
    const missing = new Set<string>()
    for (const { job, outputs } of history.recipes) {
      for (const id of [...job.images, ...outputs]) if (!assets[id]) missing.add(id)
    }
    for (const { preview } of history.versions) if (preview && !assets[preview]) missing.add(preview)
    const added = missing.size ? await api.list().catch(() => null) : []
    return { history, added: added?.filter((item) => missing.has(item.id)) }
  })
  useEffect(() => {
    let live = true
    load()
      .then(({ history, added }) => {
        if (!live) return
        if (added) added.forEach(update)
        else setError('일부 이미지의 정보를 불러오지 못했습니다.')
        setIndex(history)
      })
      .catch((e) => {
        if (live) setError(msg(e))
      })
    return () => {
      live = false
    }
  }, [attempt])

  async function act<T>(request: () => T | Promise<T>, accept?: (result: T) => void) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const value = await request()
      if (dialog.current?.open) accept?.(value)
    } catch (e) {
      if (dialog.current?.open) setError(msg(e))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }

  function show(next: StudioProps['initialTab'], canvasId?: string) {
    setTab(next)
    setSource(canvasId)
    if (index) setError('')
  }

  return (
    <dialog
      ref={dialog}
      className="studio"
      aria-label="Result Studio"
      onCancel={close}
      onKeyDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <header className="studio-head">
        <h2>
          <Images />
          Result Studio
        </h2>
        <div className="studio-choice" role="group" aria-label="기록 종류">
          <button disabled={busy} aria-pressed={tab === 'results'} onClick={() => show('results')}>
            생성 결과
          </button>
          <button disabled={busy} aria-pressed={tab === 'versions'} onClick={() => show('versions')}>
            Canvas 버전
          </button>
        </div>
        {busy && <span role="status">처리 중…</span>}
        <button className="icon" aria-label="닫기" onClick={close}>
          <X />
        </button>
      </header>
      <fieldset className="studio-body" disabled={busy} aria-busy={busy || (!index && !error)}>
        {!index ? (
          <div className="studio-empty">
            {error ? (
              <button
                onClick={() => {
                  setError('')
                  retry(attempt + 1)
                }}
              >
                다시 시도
              </button>
            ) : (
              '기록을 불러오는 중…'
            )}
          </div>
        ) : tab === 'results' ? (
          <Results
            {...props}
            index={index}
            act={act}
            selected={selected}
            select={(id) => {
              setError('')
              select(id)
            }}
            versions={(id) => show('versions', id)}
          />
        ) : (
          <Versions
            {...props}
            index={index}
            act={act}
            source={source}
            clear={() => show('versions')}
            saved={(item) => {
              setIndex({ ...index, versions: [item, ...index.versions.filter((v) => v.id !== item.id)] })
              setSource(undefined)
            }}
          />
        )}
      </fieldset>
      {error && (
        <div role="alert" className="studio-error">
          {error}
          {index && (
            <button aria-label="오류 닫기" onClick={() => setError('')}>
              <X />
            </button>
          )}
        </div>
      )}
    </dialog>
  )
}

function Results(
  props: BrowserProps & {
    selected?: string
    select: (id: string) => void
    versions: (canvasId: string) => void
  },
) {
  const { assets, index, selected, select } = props
  const [query, search] = useState('')
  const [comparing, compare] = useState<string>()
  const active = useRef<HTMLButtonElement>(null)
  const { items, byOutput, children } = useMemo(() => catalog(index.recipes, assets), [index.recipes, assets])
  const term = query.trim().toLowerCase()
  const visible = term
    ? items.filter((a) => {
        const recipe = byOutput.get(a.id)
        return [
          a.name,
          ...a.tags,
          a.folder,
          a.model,
          a.prompt,
          recipe?.job.prompt,
          recipe?.job.model,
          recipe?.project,
          recipe?.canvasName,
        ]
          .join(' ')
          .toLowerCase()
          .includes(term)
      })
    : items
  const item = visible.find((a) => a.id === selected) ?? visible[0]
  const recipe = item && byOutput.get(item.id)
  const derived = item && children.get(item.id)
  const peers = new Set([
    ...(item ? [item.id] : []),
    ...(recipe?.outputs ?? []),
    ...(recipe?.job.images ?? []),
    ...(derived ?? []),
    ...visible.map((a) => a.id),
  ])
  const images = [...peers].map((id) => assets[id]).filter(Boolean)
  const canCompare = images.length > 1
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [item?.id, query])
  return (
    <>
      <section className="studio-rail" aria-label="이미지 목록">
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="결과 검색"
            placeholder="프롬프트, 이름, 모델 검색"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <div className="studio-grid">
          {visible.map((a) => (
            <button
              key={a.id}
              aria-pressed={a === item}
              aria-label={a.name}
              title={a.name}
              onClick={() => select(a.id)}
              ref={a === item ? active : undefined}
            >
              <img src={a.thumb} loading="lazy" alt="" />
              <span>{a.name}</span>
              {a.favorite && <Star fill="currentColor" />}
            </button>
          ))}
        </div>
      </section>
      {item ? (
        <Result
          key={item.id}
          {...props}
          item={item}
          recipe={recipe}
          compare={canCompare ? () => compare(item.id) : undefined}
          derived={derived ?? []}
          jump={(id) => {
            search('')
            select(id)
          }}
        />
      ) : (
        <div className="studio-empty">
          <Images />
          {term ? '검색 결과가 없습니다.' : '생성하거나 가져온 이미지가 없습니다.'}
        </div>
      )}
      {canCompare && comparing && (
        <ImageComparison
          images={images}
          selected={comparing}
          pick={compare}
          dismiss={() => {
            if (!visible.some((a) => a.id === comparing)) search('')
            select(comparing)
            compare(undefined)
          }}
        />
      )}
    </>
  )
}

function Result({
  assets,
  item,
  recipe,
  derived,
  jump,
  versions,
  act,
  index,
  workspace,
  update,
  restore,
  compare,
  extract,
}: BrowserProps & {
  item: Asset
  recipe?: Recipe
  derived: string[]
  compare?: () => void
  jump: (id: string) => void
  versions: (canvasId: string) => void
}) {
  const job = recipe?.job
  const prompt = job?.prompt ?? item.prompt
  const model = job?.model ?? item.model
  const settings = job?.kind === 'generate' ? job : item.settings
  const source = workspace.canvases.find((c) => c.id === job?.canvas)
  const linked = index.versions.filter((v) => v.canvasId === job?.canvas)
  const [copied, setCopied] = useState(false)
  const [path, setPath] = useState(!!recipe?.hasGraph)
  const [latest, setLatest] = useState(false)
  const [branch, setBranch] = useState(false)
  const [snapshot, setSnapshot] = useState<RunSnapshot>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!recipe?.hasGraph) return
    let live = true
    api
      .recipe(recipe.job.id)
      .then((data) => {
        if (live) setSnapshot(data)
      })
      .catch((e) => {
        if (live) setError(msg(e))
      })
    return () => {
      live = false
    }
  }, [recipe, attempt])
  const hasInputs = snapshot?.graph.nodes.some((n) => n.id !== job?.node && n.data.kind !== 'group')
  const canRefresh = !!(snapshot && source && latestInputNodes(snapshot.graph, source))
  const useLatest = path && latest
  const blocked = useLatest && !canRefresh
  const missing = !useLatest && job?.images.some((id) => !assets[id])

  function links(title: string, type: string, ids: string[]) {
    if (!ids.length) return null
    return (
      <div className="studio-links" role="group" aria-label={title}>
        <strong>
          {title}
          <small>{ids.length}</small>
        </strong>
        <div>
          {ids.map((id, i) => {
            const image = assets[id]
            const name = type + ' ' + (i + 1) + ' · ' + (image?.name ?? '이미지 없음')
            return (
              <button key={id} title={name} aria-label={name} disabled={!image} onClick={() => jump(id)}>
                {image ? <img src={image.thumb} alt="" loading="lazy" /> : <ImageOff />}
                <span>{i + 1}</span>
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="studio-result">
      <section className="studio-stage" aria-label="이미지와 연결 관계">
        <div className="studio-photo">
          <img alt={item.name} src={item.url} />
        </div>
        <div className="studio-caption">
          <h3 title={item.name}>{item.name}</h3>
          <span>
            {item.width} × {item.height}
          </span>
          <button
            className="icon"
            aria-label="이미지 비교"
            title="이미지 비교"
            disabled={!compare}
            onClick={compare}
          >
            <Columns2 />
          </button>
          <button
            className="icon"
            aria-label="Image 노드로 꺼내기"
            title="Image 노드로 꺼내기"
            onClick={() => extract(item)}
          >
            <SquareArrowOutUpRight />
          </button>
          <button
            className="icon"
            aria-label="즐겨찾기"
            aria-pressed={item.favorite}
            onClick={() => act(() => api.edit(item.id, { favorite: !item.favorite }), update)}
          >
            <Star fill={item.favorite ? 'currentColor' : 'none'} />
          </button>
          <button className="icon" aria-label="다운로드" onClick={() => download(item.id)}>
            <Download />
          </button>
        </div>
        {links('참조 이미지', '참조', job?.images ?? [])}
        {links('파생 결과', '파생', derived)}
      </section>
      <aside className="studio-info" aria-label="이미지 정보">
        <div className="studio-meta">
          <h3>
            {job?.kind === 'upscale'
              ? '로컬 확대'
              : model
                ? '이미지 생성'
                : item.sample
                  ? '예제 이미지'
                  : '원본 이미지'}
          </h3>
          <p>{date(recipe?.created ?? item.created)}</p>
          <dl>
            {model && (
              <>
                <dt>모델</dt>
                <dd>{model}</dd>
              </>
            )}
            {settings && (
              <>
                <dt>생성 설정</dt>
                <dd>
                  {settings.ratio} · {settings.quality} · {settings.count}장
                </dd>
              </>
            )}
            {(recipe || item.cost != null) && (
              <>
                <dt>요청 비용</dt>
                <dd>
                  {usd(recipe ? recipe.cost : item.cost)}
                  {recipe && recipe.outputs.length > 1 && ' · ' + recipe.outputs.length + '장 합계'}
                </dd>
              </>
            )}
            {job && (
              <>
                <dt>Canvas</dt>
                <dd>
                  {[recipe.project ?? source?.project, recipe.canvasName ?? source?.name]
                    .filter(Boolean)
                    .join(' / ') || '기록 없음'}
                </dd>
              </>
            )}
          </dl>
          {job && linked.length > 0 && (
            <button className="studio-link" onClick={() => versions(job.canvas)}>
              <Layers3 />이 Canvas의 버전 {linked.length}개<ArrowRight />
            </button>
          )}
          {prompt && (
            <>
              <div className="studio-caption">
                <strong>프롬프트</strong>
                <button
                  aria-label="프롬프트 복사"
                  className="studio-link"
                  onClick={() =>
                    act(
                      () => navigator.clipboard.writeText(prompt),
                      () => setCopied(true),
                    )
                  }
                >
                  {copied ? (
                    <>
                      <Check />
                      복사됨
                    </>
                  ) : (
                    <>
                      <Copy />
                      복사
                    </>
                  )}
                </button>
              </div>
              <p className="studio-prompt">{prompt}</p>
            </>
          )}
          {snapshot && <PathInfo snapshot={snapshot} />}
          {recipe?.hasGraph &&
            !snapshot &&
            (error ? (
              <p role="alert">
                {error} 설정만 복원할 수 있습니다.
                <button
                  className="studio-link"
                  onClick={() => {
                    setError('')
                    retry(attempt + 1)
                  }}
                >
                  다시 시도
                </button>
              </p>
            ) : (
              <p role="status">관련 노드를 불러오는 중…</p>
            ))}
          {recipe && !recipe.hasGraph && (
            <p>관련 노드가 저장되지 않은 기록입니다. 설정만 복원할 수 있습니다.</p>
          )}
          {!recipe && <p>저장된 생성 기록이 없어 복원할 수 없습니다.</p>}
        </div>
        {recipe && (
          <div className="studio-actions">
            {recipe.hasGraph && (
              <Choice
                label="복원 범위"
                first="관련 노드와 연결"
                second="설정만"
                value={!path}
                change={(settingsOnly) => setPath(!settingsOnly)}
              />
            )}
            {path && hasInputs && (
              <Choice
                label="입력 시점"
                first="생성 당시"
                second="최신 입력"
                value={useLatest}
                change={setLatest}
                disabled={!canRefresh}
              />
            )}
            <Choice
              label="복원 위치"
              first="현재 Canvas"
              second="새 Canvas"
              value={branch}
              change={setBranch}
            />
            {path && hasInputs && !canRefresh && (
              <p role={blocked ? 'alert' : undefined}>
                {source ? '노드나 연결이 바뀌어' : '원본 Canvas가 없어'} 최신 입력을 사용할 수 없습니다.
                {blocked && ' ‘생성 당시’를 선택해 주세요.'}
              </p>
            )}
            {missing && <p role="alert">참조 이미지를 찾을 수 없습니다.</p>}
            {!missing && !blocked && (
              <p>
                {useLatest
                  ? '원본 Canvas의 최신 입력을 사용합니다.'
                  : branch
                    ? '새 Canvas에 복사합니다.'
                    : '현재 Canvas의 빈 공간에 추가합니다.'}{' '}
                자동 실행하지 않습니다.
              </p>
            )}
            <button
              className="solid"
              disabled={(path && !snapshot) || blocked || missing}
              onClick={() =>
                act(() =>
                  restore({
                    kind: path ? 'path' : 'settings',
                    recipe,
                    assetId: item.id,
                    snapshot: path ? snapshot : undefined,
                    destination: branch ? 'new' : 'current',
                    latest: useLatest,
                  }),
                )
              }
            >
              <Workflow />
              복원하기
            </button>
          </div>
        )}
      </aside>
    </div>
  )
}

function PathInfo({ snapshot }: { snapshot: RunSnapshot }) {
  const { nodes, edges } = snapshot.graph
  const titles = new Map(nodes.map((n) => [n.id, n.data.title]))
  return (
    <details className="studio-path">
      <summary>
        관련 경로 · 노드 {nodes.length}개 · 연결 {edges.length}개
      </summary>
      {edges.length
        ? edges.map((e) => (
            <p key={e.id}>
              {titles.get(e.source)} → {titles.get(e.target)}
            </p>
          ))
        : nodes.map((n) => <p key={n.id}>{n.data.title}</p>)}
    </details>
  )
}

function Choice({
  label,
  first,
  second,
  value,
  change,
  disabled,
}: {
  label: string
  first: string
  second: string
  value: boolean
  change: (second: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="studio-choice" role="group" aria-label={label}>
      <button aria-pressed={!value} onClick={() => change(false)}>
        {first}
      </button>
      <button aria-pressed={value} onClick={() => change(true)} disabled={disabled}>
        {second}
      </button>
    </div>
  )
}

function Versions({
  canvas,
  assets,
  index,
  source,
  clear,
  saved,
  act,
  restore,
}: BrowserProps & {
  source?: string
  clear: () => void
  saved: (item: CanvasVersion) => void
}) {
  const [name, setName] = useState('')
  const [savedName, setSavedName] = useState('')
  const retryId = useRef<string | undefined>(undefined)
  const [selected, setSelected] = useState<string>()
  const rail = useRef<HTMLDivElement>(null)
  const versions = source ? index.versions.filter((v) => v.canvasId === source) : index.versions
  const current = versions.find((v) => v.id === selected) ?? versions[0]
  const from = (key?: string) => key && index.versions.find((v) => v.id === key)?.name
  const preview = current?.preview ? assets[current.preview] : undefined

  return (
    <>
      <section className="studio-rail" aria-label="버전 목록">
        {source ? (
          <button className="studio-link" onClick={clear}>
            모든 버전 보기
            <X />
          </button>
        ) : (
          <strong>저장한 버전 · {versions.length}</strong>
        )}
        <div ref={rail} className="studio-list">
          {versions.map((v) => (
            <button
              key={v.id}
              aria-pressed={current === v}
              aria-label={v.name}
              onClick={() => setSelected(v.id)}
            >
              {v.preview && assets[v.preview] ? <img src={assets[v.preview].thumb} alt="" /> : <History />}
              <span>
                {v.name}
                <small>{date(v.created)}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
      <div className="studio-result">
        {current ? (
          <section className="studio-stage" aria-label="선택한 버전">
            <div className="studio-photo">
              {preview ? <img src={preview.url} alt={preview.name} /> : <Layers3 />}
            </div>
            <div className="studio-version">
              <h3>{current.name}</h3>
              <p>
                {current.project} / {current.canvasName}
              </p>
              <p>
                {date(current.created)} · 노드 {current.nodeCount}개 · 연결 {current.edgeCount}개
              </p>
              {current.parentId && <p>분기 원본 · {from(current.parentId) || '버전 정보 없음'}</p>}
              <button
                className="solid"
                onClick={() =>
                  act(
                    () => api.version(current.id),
                    (copy) => restore({ kind: 'version', version: current, canvas: copy }),
                  )
                }
              >
                <GitBranch />새 Canvas로 열기
              </button>
            </div>
          </section>
        ) : (
          <div className="studio-empty">
            <Layers3 />
            저장한 버전이 없습니다.
          </div>
        )}
        <aside className="studio-info">
          <form
            className="studio-save"
            onSubmit={(e) => {
              e.preventDefault()
              if (!name.trim()) return
              const id = (retryId.current ??= uid())
              act(
                () => api.saveVersion({ id, name: name.trim(), canvas, parentId: canvas.versionId }),
                (v) => {
                  saved(v)
                  setSelected(v.id)
                  setName('')
                  setSavedName(v.name)
                  retryId.current = undefined
                  rail.current?.scrollTo(0, 0)
                },
              )
            }}
          >
            <h3>현재 Canvas 저장</h3>
            <p>
              {canvas.project} / {canvas.name}
            </p>
            <p>
              노드 {canvas.nodes.length}개 · 연결 {canvas.edges.length}개
            </p>
            {canvas.versionId && <p>분기 원본 · {from(canvas.versionId) || '버전 정보 없음'}</p>}
            <label>
              버전 이름
              <input
                required
                maxLength={512}
                placeholder="예) 최종 보정 전"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setSavedName('')
                  retryId.current = undefined
                }}
              />
            </label>
            <button className="solid" disabled={!name.trim()}>
              <Plus />
              버전 저장
            </button>
            <p>
              선택한 결과와 화면 위치를 포함해 Canvas 전체를 저장합니다. 저장한 버전은 새 Canvas로 열 수
              있습니다.
            </p>
            {savedName && <p role="status">{savedName} 버전을 저장했습니다.</p>}
          </form>
        </aside>
      </div>
    </>
  )
}
