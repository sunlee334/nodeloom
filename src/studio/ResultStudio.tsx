import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  GitBranch,
  History,
  ImageOff,
  Images,
  Layers3,
  Maximize2,
  Plus,
  Search,
  SearchX,
  SquareArrowOutUpRight,
  Star,
  Workflow,
  X,
} from 'lucide-react'
import { api, download, msg, uid, usd } from '../api'
import { searchText } from '../../shared/search'
import { referencedAssets } from '../../shared/canvas'
import { language, t } from '../../shared/i18n'
import type { PanelProps } from '../app/Dialogs'
import { ImageGrid, smallThumb } from '../app/ImageGrid'
import { ImageViewer } from '../app/ImageViewer'
import { effortLabel } from '../app/GPTPicker'
import { ImageComparison } from '../canvas/blocks/Compare'
import type { CanvasVersion, HistoryIndex, Recipe, RunSnapshot, StudioProps } from '../../shared/history'
import type { Asset } from '../../shared/model'
import { latestInputNodes } from './recipes'
import './studio.css'

type Action = <T>(request: () => T | Promise<T>, accept?: (result: T) => void) => void
type BrowserProps = StudioProps & { index: HistoryIndex; act: Action }
const date = (time: number) =>
  new Date(time).toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'short' })

function graphCounts(nodes: number, edges: number) {
  return t(
    `노드 ${nodes}개 · 연결 ${edges}개`,
    `${nodes} ${nodes === 1 ? 'node' : 'nodes'} · ${edges} ${edges === 1 ? 'link' : 'links'}`,
  )
}

function catalog(index: HistoryIndex, canvas: StudioProps['canvas'], initialAssetId?: string) {
  const byOutput = new Map<string, Recipe>()
  const children = new Map<string, string[]>()
  for (const recipe of index.recipes) {
    for (const id of recipe.outputs) byOutput.set(id, recipe)
    for (const id of recipe.job.images) {
      const outputs = children.get(id) ?? []
      outputs.push(...recipe.outputs)
      children.set(id, outputs)
    }
  }
  const ids = new Set([...byOutput.keys(), ...children.keys(), ...referencedAssets([canvas])])
  for (const { preview } of index.versions) if (preview) ids.add(preview)
  if (initialAssetId) ids.add(initialAssetId)
  return { ids, byOutput, children }
}

export function ResultStudio({ feedback, ...props }: StudioProps & PanelProps) {
  const { initialTab, initialAssetId, close, assets, addAssets } = props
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
    const added = missing.size ? await api.resolve([...missing]).catch(() => null) : []
    return { history, added: added?.filter((item) => missing.has(item.id)) }
  })
  useEffect(() => {
    let live = true
    load()
      .then(({ history, added }) => {
        if (!live) return
        if (added) addAssets(added)
        else
          setError(t('일부 이미지의 정보를 불러오지 못했습니다.', 'Could not load details for some images.'))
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
      onKeyDown={(event) => {
        event.stopPropagation()
        if (
          (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') ||
          tab !== 'results' ||
          busy ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          !(event.target instanceof HTMLElement) ||
          event.target.closest('dialog') !== event.currentTarget ||
          event.target.isContentEditable ||
          event.target.closest('input, textarea, select')
        )
          return
        const button = event.currentTarget.querySelector<HTMLButtonElement>(
          `button[aria-keyshortcuts="${event.key}"]`,
        )
        if (!button) return
        event.preventDefault()
        button.focus({ preventScroll: true })
        button.click()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <header className="studio-head">
        <h2>
          <Images />
          Result Studio
        </h2>
        <div className="studio-choice" role="group" aria-label={t('기록 종류', 'History type')}>
          <button disabled={busy} aria-pressed={tab === 'results'} onClick={() => show('results')}>
            {t('생성 결과', 'Results')}
          </button>
          <button disabled={busy} aria-pressed={tab === 'versions'} onClick={() => show('versions')}>
            {t('캔버스 버전', 'Canvas versions')}
          </button>
        </div>
        {busy && <span role="status">{t('처리 중…', 'Working…')}</span>}
        <button className="icon" aria-label={t('닫기', 'Close')} onClick={close}>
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
                {t('다시 시도', 'Try again')}
              </button>
            ) : (
              t('기록을 불러오는 중…', 'Loading history…')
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
            <button aria-label={t('오류 닫기', 'Dismiss error')} onClick={() => setError('')}>
              <X />
            </button>
          )}
        </div>
      )}
      {feedback}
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
  const { assets, index, canvas, initialAssetId, selected, select } = props
  const [query, search] = useState('')
  const [comparing, compare] = useState<string>()
  const title = useRef<HTMLHeadingElement>(null)
  const { ids, byOutput, children } = useMemo(
    () => catalog(index, canvas, initialAssetId),
    [index, canvas, initialAssetId],
  )
  const items = useMemo(() => [...ids].map((id) => assets[id]).filter(Boolean), [ids, assets])
  const term = searchText(query.trim())
  const visible = term
    ? items.filter((a) => {
        const recipe = byOutput.get(a.id)
        return searchText(
          [
            a.name,
            ...a.tags,
            a.folder,
            a.model,
            a.prompt,
            recipe?.job.prompt,
            recipe?.job.model,
            recipe?.project,
            recipe?.canvasName,
          ].join(' '),
        ).includes(term)
      })
    : items
  const activeIndex = Math.max(
    0,
    visible.findIndex((a) => a.id === selected),
  )
  const item = visible[activeIndex]
  const previous = visible[activeIndex - 1]
  const next = visible[activeIndex + 1]
  const recipe = item && byOutput.get(item.id)
  const derived = item && children.get(item.id)
  const related = [...(recipe?.outputs ?? []), ...(recipe?.job.images ?? []), ...(derived ?? [])]
  const canCompare = visible.length > 1 || related.some((id) => id !== item?.id && assets[id])
  useLayoutEffect(() => {
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true })
  }, [comparing, item, query])

  function comparisonImages() {
    const ids = new Set([item.id, ...related, ...visible.map((a) => a.id)])
    return [...ids].map((id) => assets[id]).filter(Boolean)
  }
  return (
    <>
      <section className="studio-rail" aria-label={t('이미지 목록', 'Images')}>
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={t('결과 검색', 'Search results')}
            aria-describedby="studio-scope"
            placeholder={t('프롬프트, 이름, 모델 검색', 'Prompt, name, model')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <div className="studio-count">
          <span aria-live="polite">
            {term
              ? t(
                  `검색 결과 ${visible.length}장`,
                  `${visible.length} ${visible.length === 1 ? 'match' : 'matches'}`,
                )
              : t(`이미지 ${items.length}장`, `${items.length} ${items.length === 1 ? 'image' : 'images'}`)}
          </span>
          {query && (
            <button className="studio-link" onClick={() => search('')}>
              <X />
              {t('검색 지우기', 'Clear search')}
            </button>
          )}
        </div>
        <small id="studio-scope">
          {t(
            '현재 캔버스, 생성 기록, 버전 미리보기와 직접 연 이미지를 검색합니다. 모든 원본은 라이브러리에서 찾을 수 있습니다.',
            'Search this canvas, run history, version previews and images opened here. Find all originals in the library.',
          )}
        </small>
        <ImageGrid className="studio-grid" items={visible} key={query} activeIndex={activeIndex}>
          {(a) => (
            <button
              key={a.id}
              aria-pressed={a === item}
              aria-label={a.name}
              title={a.name}
              onClick={() => select(a.id)}
            >
              <img src={smallThumb(a)} loading="lazy" decoding="async" alt="" />
              <span>{a.name}</span>
              {a.favorite && <Star fill="currentColor" />}
            </button>
          )}
        </ImageGrid>
      </section>
      {item ? (
        <div className="studio-result studio-viewer">
          <div className="studio-navigation">
            <div>
              <h3 ref={title} tabIndex={-1} title={item.name}>
                {item.name}
              </h3>
              <small>
                {item.width} × {item.height}
              </small>
            </div>
            <button
              className="icon"
              aria-label={t('이전 이미지', 'Previous image')}
              title={t('이전 이미지 (←)', 'Previous image (←)')}
              aria-keyshortcuts="ArrowLeft"
              aria-disabled={!previous}
              onClick={() => previous && select(previous.id)}
            >
              <ChevronLeft />
            </button>
            <span aria-live="polite">
              {activeIndex + 1} / {visible.length}
            </span>
            <button
              className="icon"
              aria-label={t('다음 이미지', 'Next image')}
              title={t('다음 이미지 (→)', 'Next image (→)')}
              aria-keyshortcuts="ArrowRight"
              aria-disabled={!next}
              onClick={() => next && select(next.id)}
            >
              <ChevronRight />
            </button>
          </div>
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
        </div>
      ) : (
        <div className="studio-empty">
          {term ? (
            <>
              <SearchX />
              <h3>{t('검색 결과가 없습니다.', 'No results found.')}</h3>
              <p>{t('다른 이름이나 프롬프트로 검색해 보세요.', 'Try a different name or prompt.')}</p>
            </>
          ) : (
            <>
              <Images />
              {t(
                '이미지를 생성하거나 가져오면 여기에 표시됩니다.',
                'Generate or import an image to see it here.',
              )}
            </>
          )}
        </div>
      )}
      {canCompare && comparing && (
        <ImageComparison
          images={comparisonImages()}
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
  addAssets,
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
  const [viewing, setViewing] = useState(false)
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
  const latestNodes = snapshot && source && latestInputNodes(snapshot.graph, source)
  const canRefresh = !!latestNodes
  const useLatest = path && latest
  const blocked = useLatest && !canRefresh
  const missing = !useLatest && job?.images.some((id) => !assets[id])

  function selectInputs(latest: boolean) {
    if (!latest || !latestNodes || !snapshot) return setLatest(false)
    const needed = new Set<string>()
    for (const { id } of snapshot.graph.nodes) {
      if (id === job?.node) continue
      const data = latestNodes.get(id)!.data
      const image = data.assetId ?? data.selected ?? data.batch?.[0]
      if (image && !assets[image]) needed.add(image)
    }
    if (!needed.size) return setLatest(true)
    act(
      () => api.resolve([...needed]),
      (items) => {
        addAssets(items)
        setLatest(true)
      },
    )
  }

  function links(title: string, type: string, ids: string[]) {
    if (!ids.length) return null
    return (
      <div className="studio-links" role="group" aria-label={title}>
        <strong>
          {title}
          <small>{ids.length}</small>
        </strong>
        <ImageGrid items={ids}>
          {(id, i) => {
            const image = assets[id]
            const name = type + ' ' + (i + 1) + ' · ' + (image?.name ?? t('이미지 없음', 'Image unavailable'))
            return (
              <button key={id} title={name} aria-label={name} disabled={!image} onClick={() => jump(id)}>
                {image ? <img src={smallThumb(image)} alt="" loading="lazy" /> : <ImageOff />}
                <span>{i + 1}</span>
              </button>
            )
          }}
        </ImageGrid>
      </div>
    )
  }

  return (
    <>
      <section className="studio-stage" aria-label={t('이미지와 연결 관계', 'Image and related results')}>
        <button
          className="studio-photo"
          aria-label={t('원본 보기', 'View original')}
          title={t('원본 보기', 'View original')}
          onClick={() => setViewing(true)}
        >
          <img alt={item.name} src={item.url} />
          <Maximize2 />
        </button>
        {viewing && <ImageViewer asset={item} close={() => setViewing(false)} />}
        <div className="studio-caption">
          <button
            className="studio-compare"
            aria-label={t('이미지 비교', 'Compare images')}
            title={t('이미지 비교', 'Compare images')}
            disabled={!compare}
            onClick={compare}
          >
            <Columns2 />
            {t('이미지 비교', 'Compare')}
          </button>
          <button
            className="studio-extract"
            aria-label={t('Image 노드로 꺼내기', 'Add as Image node')}
            title={t('Image 노드로 꺼내기', 'Add as Image node')}
            onClick={() => extract(item)}
          >
            <SquareArrowOutUpRight />
            {t('Image 노드로 꺼내기', 'Add as Image node')}
          </button>
          <button
            className="icon"
            aria-label={t('즐겨찾기', 'Favorite')}
            title={t('즐겨찾기', 'Favorite')}
            aria-pressed={item.favorite}
            onClick={() => act(() => api.edit(item.id, { favorite: !item.favorite }), update)}
          >
            <Star fill={item.favorite ? 'currentColor' : 'none'} />
          </button>
          <button
            className="icon"
            aria-label={t('다운로드', 'Download')}
            title={t('다운로드', 'Download')}
            onClick={() => download(item.id)}
          >
            <Download />
          </button>
        </div>
        {links(t('참조 이미지', 'References'), t('참조', 'Reference'), job?.images ?? [])}
        {links(t('파생 결과', 'Derived images'), t('파생', 'Derived image'), derived)}
      </section>
      <aside className="studio-info" aria-label={t('이미지 정보', 'Image details')}>
        <div className="studio-meta">
          <h3>
            {job?.kind === 'upscale'
              ? t('로컬 확대', 'Local upscale')
              : model
                ? t('이미지 생성', 'Generated image')
                : item.sample
                  ? t('예제 이미지', 'Sample image')
                  : t('원본 이미지', 'Original image')}
          </h3>
          <p>{date(recipe?.created ?? item.created)}</p>
          <dl>
            {item.folder && (
              <>
                <dt>{t('폴더', 'Folder')}</dt>
                <dd>{item.folder}</dd>
              </>
            )}
            {item.tags.length > 0 && (
              <>
                <dt>{t('태그', 'Tags')}</dt>
                <dd>{item.tags.join(', ')}</dd>
              </>
            )}
            {model && (
              <>
                <dt>{t('모델', 'Model')}</dt>
                <dd>{model}</dd>
              </>
            )}
            {job?.effort && (
              <>
                <dt>{t('추론 강도', 'Reasoning effort')}</dt>
                <dd>{effortLabel(job.effort, true)}</dd>
                <dt>{t('사용 방식', 'Access')}</dt>
                <dd>{t('ChatGPT 구독', 'ChatGPT subscription')}</dd>
              </>
            )}
            {job?.optimizeReferences && (
              <>
                <dt>{t('참조 최적화', 'Optimized references')}</dt>
                <dd>
                  WebP · 1,536 px · Q90 ·{' '}
                  {job.images
                    .map((id) => assets[id])
                    .filter(Boolean)
                    .map((a) => a.width + '×' + a.height)
                    .join(', ')}
                </dd>
              </>
            )}
            {settings && (
              <>
                <dt>{t('생성 설정', 'Settings')}</dt>
                <dd>
                  {settings.ratio} · {settings.quality} · {settings.count}
                  {t('장', settings.count === 1 ? ' image' : ' images')}
                </dd>
              </>
            )}
            {!job?.effort && (recipe || item.cost != null) && (
              <>
                <dt>{t('요청 비용', 'Request cost')}</dt>
                <dd>
                  {usd(recipe ? recipe.cost : item.cost)}
                  {recipe &&
                    recipe.outputs.length > 1 &&
                    ' · ' + recipe.outputs.length + t('장 합계', ' images total')}
                </dd>
              </>
            )}
            {job && (
              <>
                <dt>{t('캔버스', 'Canvas')}</dt>
                <dd>{recipe.canvasName || source?.name || t('기록 없음', 'No record')}</dd>
              </>
            )}
          </dl>
          {job && linked.length > 0 && (
            <button className="studio-link" onClick={() => versions(job.canvas)}>
              <Layers3 />
              {t(`이 캔버스의 버전 ${linked.length}개`, `Canvas versions · ${linked.length}`)}
              <ArrowRight />
            </button>
          )}
          {prompt && (
            <>
              <div className="studio-caption">
                <strong>{t('프롬프트', 'Prompt')}</strong>
                <button
                  aria-label={t('프롬프트 복사', 'Copy prompt')}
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
                      {t('복사됨', 'Copied')}
                    </>
                  ) : (
                    <>
                      <Copy />
                      {t('복사', 'Copy')}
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
                {error} {t('설정만 복원할 수 있습니다.', 'You can restore settings only.')}
                <button
                  className="studio-link"
                  onClick={() => {
                    setError('')
                    retry(attempt + 1)
                  }}
                >
                  {t('다시 시도', 'Try again')}
                </button>
              </p>
            ) : (
              <p role="status">{t('관련 노드를 불러오는 중…', 'Loading related nodes…')}</p>
            ))}
          {recipe && !recipe.hasGraph && (
            <p>
              {t(
                '관련 노드가 저장되지 않은 기록입니다. 설정만 복원할 수 있습니다.',
                'No nodes were saved with this result. You can restore settings only.',
              )}
            </p>
          )}
          {!recipe && (
            <p>
              {t(
                '저장된 생성 기록이 없습니다. Image 노드로 꺼내 새 작업에 사용할 수 있습니다.',
                'This image has no saved run. Add it as an Image node to use it in a new workflow.',
              )}
            </p>
          )}
        </div>
        {recipe && (
          <div className="studio-actions">
            {recipe.hasGraph && (
              <Choice
                label={t('복원 범위', 'Restore options')}
                first={t('관련 노드와 연결', 'Nodes and links')}
                second={t('설정만', 'Settings only')}
                value={!path}
                change={(settingsOnly) => setPath(!settingsOnly)}
              />
            )}
            {path && hasInputs && (
              <Choice
                label={t('입력 시점', 'Inputs')}
                first={t('생성 당시', 'Original inputs')}
                second={t('최신 입력', 'Latest inputs')}
                value={useLatest}
                change={selectInputs}
                disabled={!canRefresh}
              />
            )}
            <Choice
              label={t('복원 위치', 'Destination')}
              first={t('현재 캔버스', 'Current canvas')}
              second={t('새 캔버스', 'New canvas')}
              value={branch}
              change={setBranch}
            />
            {path && hasInputs && !canRefresh && (
              <p role={blocked ? 'alert' : undefined}>
                {source
                  ? t(
                      '노드나 연결이 바뀌어 최신 입력을 사용할 수 없습니다.',
                      'The nodes or links changed. Latest inputs are unavailable.',
                    )
                  : t(
                      '원본 캔버스가 없어 최신 입력을 사용할 수 없습니다.',
                      'The original canvas is missing. Latest inputs are unavailable.',
                    )}
                {blocked && t(' ‘생성 당시’를 선택해 주세요.', ' Choose “Original inputs”.')}
              </p>
            )}
            {missing && (
              <p role="alert">{t('참조 이미지를 찾을 수 없습니다.', 'A reference image is missing.')}</p>
            )}
            {!missing && !blocked && (
              <p>
                {useLatest
                  ? t(
                      '원본 캔버스의 최신 입력을 사용합니다.',
                      'Use the latest inputs from the original canvas.',
                    )
                  : branch
                    ? t('새 캔버스에 복사합니다.', 'Copy to a new canvas.')
                    : t('현재 캔버스의 빈 공간에 추가합니다.', 'Add to an empty area of this canvas.')}{' '}
                {t('자동 실행하지 않습니다.', 'Nodes won’t run automatically.')}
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
              {t('복원하기', 'Restore')}
            </button>
          </div>
        )}
      </aside>
    </>
  )
}

function PathInfo({ snapshot }: { snapshot: RunSnapshot }) {
  const { nodes, edges } = snapshot.graph
  const titles = new Map(nodes.map((n) => [n.id, n.data.title]))
  return (
    <details className="studio-path">
      <summary>
        {t('관련 경로', 'Workflow')} · {graphCounts(nodes.length, edges.length)}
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
  const versions = source ? index.versions.filter((v) => v.canvasId === source) : index.versions
  const activeIndex = Math.max(
    0,
    versions.findIndex((v) => v.id === selected),
  )
  const current = versions[activeIndex]
  const from = (key?: string) => key && index.versions.find((v) => v.id === key)?.name
  const preview = current?.preview ? assets[current.preview] : undefined

  return (
    <>
      <section className="studio-rail" aria-label={t('버전 목록', 'Versions')}>
        {source ? (
          <button className="studio-link" onClick={clear}>
            {t('모든 버전 보기', 'Show all versions')}
            <X />
          </button>
        ) : (
          <strong>
            {t('저장한 버전', 'Saved versions')} · {versions.length}
          </strong>
        )}
        <ImageGrid className="studio-list" key={versions[0]?.id} items={versions} activeIndex={activeIndex}>
          {(v) => (
            <button
              key={v.id}
              aria-pressed={current === v}
              aria-label={v.name}
              onClick={() => setSelected(v.id)}
            >
              {v.preview && assets[v.preview] ? (
                <img src={smallThumb(assets[v.preview])} alt="" loading="lazy" />
              ) : (
                <History />
              )}
              <span>
                {v.name}
                <small>{date(v.created)}</small>
              </span>
            </button>
          )}
        </ImageGrid>
      </section>
      <div className="studio-result">
        {current ? (
          <section className="studio-stage" aria-label={t('선택한 버전', 'Selected version')}>
            <div className="studio-photo">
              {preview ? <img src={preview.url} alt={preview.name} /> : <Layers3 />}
            </div>
            <div className="studio-version">
              <h3>{current.name}</h3>
              <p>{current.canvasName}</p>
              <p>
                {date(current.created)} · {graphCounts(current.nodeCount, current.edgeCount)}
              </p>
              {current.parentId && (
                <p>
                  {t('분기 원본', 'Branched from')} ·{' '}
                  {from(current.parentId) || t('버전 정보 없음', 'Version unavailable')}
                </p>
              )}
              <button
                className="solid"
                onClick={() =>
                  act(
                    () => api.version(current.id),
                    (copy) => restore({ kind: 'version', version: current, canvas: copy }),
                  )
                }
              >
                <GitBranch />
                {t('새 캔버스로 열기', 'Open in new canvas')}
              </button>
            </div>
          </section>
        ) : (
          <div className="studio-empty">
            <Layers3 />
            {t('저장한 버전이 없습니다.', 'No saved versions.')}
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
                },
              )
            }}
          >
            <h3>{t('현재 캔버스 저장', 'Save current canvas')}</h3>
            <p>{canvas.name}</p>
            <p>{graphCounts(canvas.nodes.length, canvas.edges.length)}</p>
            {canvas.versionId && (
              <p>
                {t('분기 원본', 'Branched from')} ·{' '}
                {from(canvas.versionId) || t('버전 정보 없음', 'Version unavailable')}
              </p>
            )}
            <label>
              {t('버전 이름', 'Version name')}
              <input
                required
                maxLength={512}
                placeholder={t('예) 최종 보정 전', 'Before final edits')}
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
              {t('버전 저장', 'Save version')}
            </button>
            <p>
              {t(
                '선택한 결과와 화면 위치를 포함해 캔버스 전체를 저장합니다. 저장한 버전은 새 캔버스로 열 수 있습니다.',
                'Save the entire canvas, including the selected results and current view. You can open this version in a new canvas.',
              )}
            </p>
            {savedName && (
              <p role="status">{t(`${savedName} 버전을 저장했습니다.`, `Saved version “${savedName}”.`)}</p>
            )}
          </form>
        </aside>
      </div>
    </>
  )
}
