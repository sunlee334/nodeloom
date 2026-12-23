import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Film,
  History,
  LoaderCircle,
  RefreshCw,
  Scissors,
  Send,
  UserRound,
} from 'lucide-react'
import { t } from '../../shared/i18n'
import {
  maxEditMs,
  maxShots,
  quoteMillis,
  validRange,
  type ReelCatalog,
  type ReelEdit,
  type ReelMedia,
  type ReelPlan,
  type ReelRun,
} from '../../shared/reels'
import { msg } from '../api'
import { Dialog, type PanelProps } from '../app/Dialogs'
import type { PhotoSource } from '../character/PhotoPicker'
import { reels } from './api'
import { fetchSource, parseSource } from './sources'
import { defaultDraft, editError, firstShot, freshEdit, requestDraft, reuseDraft, totalMs } from './draft'
import { Reference, type SocialLink } from './Reference'
import { Generate, costLabel, EngineSetup, FalStorageNotice, PlanDetails } from './Generate'
import { Preview, Download } from './Preview'
import { Runs } from './Runs'
import { Edit } from './Edit'
import './reels.css'

const tabs = ['source', 'generate', 'runs', 'edit'] as const
type Tab = (typeof tabs)[number]
type View = Tab | ReelPlan
const empty: ReelCatalog = { media: [], runs: [], engines: { fal: [], local: [] } }
function prepend<T extends { id: string }>(item: T, list: T[]) {
  return [item, ...list.filter((row) => row.id !== item.id)]
}

export default function ReelsStudio({ feedback, close, ...photos }: PhotoSource & PanelProps) {
  const [catalog, setCatalog] = useState(empty)
  const [view, setView] = useState<View>('source')
  const [link, setLink] = useState<SocialLink>()
  const [draft, setDraft] = useState(defaultDraft)
  const [acknowledged, setAcknowledged] = useState('')
  const [historyId, setHistoryId] = useState('')
  const [compare, setCompare] = useState(false)
  const [timeline, setTimeline] = useState<ReelEdit>()
  const edit = timeline ?? freshEdit()
  const [index, setIndex] = useState(0)
  const [output, setOutput] = useState<ReelMedia>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)

  async function work(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(label)
    setError('')
    try {
      await action(controller.signal)
    } catch (reason) {
      if (!controller.signal.aborted) setError(msg(reason))
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy('')
      }
    }
  }

  function reload() {
    return work(t('영상 목록을 불러오는 중…', 'Loading videos…'), async (signal) => {
      const updated = await reels.catalog(signal)
      if (!signal.aborted) setCatalog(updated)
    })
  }
  useEffect(() => {
    void reload()
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [])

  const videos = catalog.media.filter((m) => m.kind !== 'music')
  const file = (id: string | undefined) => videos.find((m) => m.id === id)
  const source = file(draft.mediaId)
  const active = catalog.runs.find((r) => r.id === historyId) ?? catalog.runs[0]
  const selected = file(active?.draft.mediaId)
  const shot = edit.shots[index]
  const ready = catalog.engines[draft.engine].includes(draft.mode)
  const issue = editError(edit, catalog.media)
  const tab = typeof view === 'string' ? view : 'generate'
  const labels = {
    source: t('참고 영상', 'Reference'),
    generate: t('캐릭터 · 생성', 'Character & generation'),
    runs: t('생성 기록', 'History'),
    edit: t('편집 · 저장', 'Edit & export'),
  }
  const icons = { source: Film, generate: UserRound, runs: History, edit: Scissors }
  function updateEdit(next: ReelEdit) {
    setError('')
    setOutput(undefined)
    setTimeline(next)
  }
  function show(next: Tab) {
    setError('')
    setAcknowledged('')
    setView(next)
    if (next === 'edit' && !timeline) setTimeline(freshEdit(source))
  }
  function choose(video: ReelMedia) {
    setError('')
    setLink(undefined)
    setDraft({
      ...draft,
      mediaId: video.id,
      startMs: 0,
      durationMs: Math.min(5000, Math.floor(video.durationMs / 1000) * 1000),
    })
  }
  function saveMedia(item: ReelMedia) {
    setCatalog((prev) => ({ ...prev, media: prepend(item, prev.media) }))
    if (item.kind === 'music') updateEdit({ ...edit, musicId: item.id })
    if (item.kind === 'video') choose(item)
    if (item.kind === 'export') setOutput(item)
  }
  function upload(kind: 'video' | 'music', input: File | string) {
    void work(t('미디어를 가져오는 중…', 'Importing media…'), async (signal) => {
      if (typeof input === 'string') {
        const parsed = parseSource(input)
        if (parsed.kind === 'social') {
          setLink(parsed)
          setDraft({ ...draft, mediaId: '' })
          return
        }
        input = await fetchSource(parsed.url, signal)
      }
      if (!signal.aborted) saveMedia(await reels.upload(kind, input, signal))
    })
  }
  function selectRun(id: string) {
    setError('')
    setHistoryId(id)
    setCompare(false)
  }
  function updateRun(run: ReelRun) {
    setCatalog((prev) => ({
      ...prev,
      runs: prepend(run, prev.runs),
      media: run.result ? prepend(run.result, prev.media) : prev.media,
    }))
    selectRun(run.id)
    setView('runs')
  }
  function approve(plan: ReelPlan) {
    void work(t('영상 생성 요청을 전송하는 중…', 'Submitting generation request…'), async (signal) => {
      try {
        updateRun(await reels.approve(plan, signal))
      } catch (reason) {
        setView('runs')
        const data = await reels.catalog(signal).catch(() => undefined)
        if (data) {
          setCatalog(data)
          if (data.runs.some((run) => run.id === plan.id)) {
            selectRun(plan.id)
            return
          }
        }
        throw new Error(
          msg(reason) +
            ' ' +
            t(
              '다시 생성하기 전에 기록을 새로고침해 접수 여부를 확인하세요.',
              'Refresh the history to check for a submission before generating again.',
            ),
        )
      }
    })
  }
  function editButton(item: ReelMedia) {
    const exists = edit.shots.findIndex((s) => s.mediaId === item.id)
    const space = maxEditMs - totalMs(edit.shots)
    const append = exists < 0 && !!edit.shots.length
    return (
      <button
        className="reel-soft"
        disabled={append && (edit.shots.length >= maxShots || !(space >= 500))}
        onClick={() => {
          show('edit')
          if (exists < 0) updateEdit({ ...edit, shots: [...edit.shots, firstShot(item, space)] })
          setIndex(exists < 0 ? edit.shots.length : exists)
          setOutput(undefined)
        }}
      >
        <Scissors />
        {append ? t('편집에 추가', 'Add to edit') : t('이 영상 편집', 'Edit this video')}
      </button>
    )
  }

  let panel: ReactNode
  let preview: ReactNode
  let buttons: ReactNode
  let hint: ReactNode
  if (view === 'source') {
    preview = (
      <Preview media={source}>
        {link?.embed ? (
          <iframe
            title={link.platform + t(' 미리보기', ' preview')}
            src={link.embed}
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
            referrerPolicy="strict-origin-when-cross-origin"
            allow="fullscreen"
          />
        ) : undefined}
      </Preview>
    )
    panel = (
      <Reference
        sources={videos}
        selected={source}
        link={link}
        reload={reload}
        choose={choose}
        upload={(file) => upload('video', file)}
        load={(url) => upload('video', url)}
      />
    )
    hint = source ? (
      <Download media={source} />
    ) : (
      t(
        '영상 파일을 준비하면 생성과 편집을 시작할 수 있어요.',
        'Import a video file to start generating or editing.',
      )
    )
    buttons = (
      <>
        {source && editButton(source)}
        <button className="solid" disabled={!source} onClick={() => show('generate')}>
          {t('캐릭터 선택', 'Choose character')}
          <ArrowRight />
        </button>
      </>
    )
  } else if (view === 'generate') {
    const payload = requestDraft(draft)
    const valid = source && validRange(payload, source.durationMs, draft.mode)
    preview = (
      <Preview media={source} range={payload} changeStart={(startMs) => setDraft({ ...draft, startMs })} />
    )
    panel = <Generate photos={photos} source={source} draft={draft} update={setDraft} ready={ready} />
    const reason = !source
      ? t('참고 영상 파일을 선택하세요.', 'Choose a reference video file.')
      : !valid
        ? t(
            '원본 안에서 유효한 시작과 길이를 지정하세요.',
            'Choose a valid start and duration within the source.',
          )
        : !draft.faceId || !draft.bodyId
          ? t('얼굴과 전신 사진을 선택하세요.', 'Choose face and full-body photos.')
          : ''
    hint =
      reason ||
      (draft.engine === 'local'
        ? t('로컬 생성', 'Local generation')
        : t('예상 비용 ', 'Estimated ') + costLabel(quoteMillis(draft.engine, payload)))
    buttons = (
      <button
        className="solid"
        disabled={!!reason}
        onClick={() =>
          work(t('요청을 준비하는 중…', 'Preparing request…'), async (signal) => {
            const plan = await reels.review(payload, signal)
            setAcknowledged('')
            setView(plan)
          })
        }
      >
        {t('생성 요청 검토', 'Review request')}
        <ArrowRight />
      </button>
    )
  } else if (view === 'runs') {
    const result = active?.result
    preview =
      result && !compare ? (
        <Preview media={result} />
      ) : (
        <Preview media={selected} range={active?.draft} other={result} />
      )
    panel = (
      <Runs
        runs={catalog.runs}
        active={active}
        reference={selected}
        select={selectRun}
        reload={reload}
        compare={compare}
        toggle={() => setCompare(!compare)}
      />
    )
    buttons = active && (
      <>
        <button
          onClick={() => {
            setDraft(reuseDraft(active.draft, photos.profiles))
            setLink(undefined)
            show('generate')
          }}
        >
          {t('설정 재사용', 'Reuse settings')}
        </button>
        {result && editButton(result)}
        {result && <Download media={result} />}
        {(active.state === 'pending' || active.state === 'submitting') && (
          <button
            className="solid"
            onClick={() =>
              work(t('결과를 확인하는 중…', 'Checking result…'), async (signal) =>
                updateRun(await reels.refresh(active, signal)),
              )
            }
          >
            <RefreshCw />
            {t('상태 확인', 'Check status')}
          </button>
        )}
      </>
    )
  } else if (view === 'edit') {
    preview = output ? (
      <Preview media={output} />
    ) : (
      <Preview
        media={file(shot?.mediaId)}
        range={shot}
        changeStart={(startMs) =>
          updateEdit({ ...edit, shots: edit.shots.with(index, { ...shot, startMs }) })
        }
      />
    )
    panel = (
      <Edit
        media={catalog.media}
        edit={edit}
        current={index}
        select={(i) => {
          setOutput(undefined)
          setIndex(i)
        }}
        change={updateEdit}
        upload={(file) => upload('music', file)}
      />
    )
    hint =
      issue ||
      (output
        ? t('완성본 · 1080 × 1920', 'Finished · 1080 × 1920')
        : t(
            '클립 원본을 미리 봅니다. 편집 결과는 MP4를 만든 뒤 확인하세요.',
            'Previewing one source clip. Render the MP4 to review all edits.',
          ))
    buttons = output ? (
      <>
        <button onClick={() => setOutput(undefined)}>{t('계속 편집', 'Continue editing')}</button>
        <Download media={output} />
      </>
    ) : (
      <button
        className="solid"
        disabled={!!issue}
        onClick={() =>
          work(t('이 기기에서 MP4를 만드는 중…', 'Rendering MP4 locally…'), async (signal) => {
            saveMedia(await reels.render(edit, signal))
          })
        }
      >
        <Film />
        {t('MP4 만들기', 'Render MP4')}
      </button>
    )
  } else {
    const available = catalog.engines[view.draft.engine].includes(view.draft.mode)
    preview = <Preview media={file(view.draft.mediaId)} range={view.draft} />
    panel = (
      <>
        <section>
          <h3>{t('생성 요청 검토', 'Review request')}</h3>
          <div className="reel-message">
            {view.draft.engine === 'fal'
              ? t(
                  '승인하면 선택한 두 사진, 소리를 뺀 영상 구간과 지시문을 fal.ai로 보내고 별도 요금이 발생합니다. 실제 요금은 제공자에 따라 달라질 수 있습니다.',
                  'Approval sends both photos, the silent clip and instructions to fal.ai. This is billed separately. Actual charges may vary.',
                )
              : t(
                  '승인하면 사진, 소리를 뺀 영상 구간과 지시문을 설정한 로컬 ComfyUI에 전달합니다.',
                  'Approval sends the photos, silent clip and instructions to your local ComfyUI workflow.',
                )}
            {view.draft.engine === 'fal' && <FalStorageNotice />}
          </div>
          {!available && <EngineSetup engine={view.draft.engine} />}
        </section>
        <PlanDetails plan={view} source={file(view.draft.mediaId)} />
      </>
    )
    const paid = view.draft.engine === 'fal'
    const confirmCost = t(
      '전송 자료와 예상 비용을 확인했습니다.',
      'I reviewed the inputs and estimated cost.',
    )
    hint =
      paid && available ? (
        <label className="reel-check">
          <input
            type="checkbox"
            checked={acknowledged === view.id}
            aria-label={confirmCost}
            onChange={(event) => setAcknowledged(event.target.checked ? view.id : '')}
          />
          {confirmCost} <strong>{costLabel(view.costMillis)}</strong>
        </label>
      ) : paid ? (
        t('예상 비용 ', 'Estimated ') + costLabel(view.costMillis)
      ) : (
        'ComfyUI'
      )
    buttons = (
      <>
        <button onClick={() => show('generate')}>
          <ArrowLeft />
          {t('수정', 'Edit')}
        </button>
        <button
          disabled={!available || (paid && acknowledged !== view.id)}
          className="solid"
          onClick={() => approve(view)}
        >
          <Send />
          {t('승인하고 생성', 'Approve and generate')}
        </button>
      </>
    )
  }

  return (
    <Dialog title={t('릴스 스튜디오', 'Reels studio')} wide close={close} feedback={feedback}>
      <div
        className="reels"
        aria-busy={!!busy}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault()
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          if (!busy && view === 'source' && event.dataTransfer.files[0])
            upload('video', event.dataTransfer.files[0])
        }}
      >
        <nav inert={!!busy} aria-label={t('릴스 도구', 'Reels tools')}>
          {tabs.map((key) => {
            const Icon = icons[key]
            return (
              <button key={key} aria-pressed={key === tab} onClick={() => show(key)}>
                <Icon />
                {labels[key]}
              </button>
            )
          })}
        </nav>
        <div inert={!!busy} className="reel-workspace" key={typeof view === 'string' ? view : 'review'}>
          {preview}
          <div className="reel-panel">{panel}</div>
        </div>
        <footer>
          {busy ? (
            <div role="status">
              <LoaderCircle size={16} />
              {busy}
            </div>
          ) : (
            <>
              <div>{error ? <span role="alert">{error}</span> : hint}</div>
              <div className="reel-row">{buttons}</div>
            </>
          )}
        </footer>
      </div>
    </Dialog>
  )
}
