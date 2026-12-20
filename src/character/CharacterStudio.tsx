import { useState } from 'react'
import { Images, Plus, ScanEye, ScanFace, Search, UserRoundPen, UserRoundPlus, X } from 'lucide-react'
import { t } from '../../shared/i18n'
import { photoKey } from '../../shared/graph/campaign'
import type { Graph, InfluencerProfile } from '../../shared/model'
import { uid } from '../api'
import { Dialog, type PanelProps } from '../app/Dialogs'
import type { SaveState } from '../app/workspace'
import { bodyGuideIds, defaultGuideIds, guideCatalog, type GuideItem } from './catalog'
import { characterGraph, characterIssue, photoIds, type CharacterPlan, type Identity } from './graph'
import { PhotoPicker, Thumb, type PhotoSource } from './PhotoPicker'
import { fixedPrompt, traitHeading, type referenceResult, type Trait } from './reference'
import { guideTopics } from './topics'
import { useCharacterPhotos } from './useCharacterPhotos'
import { referenceDraft, ReferenceStudio } from './ReferenceStudio'
import './studio.css'

type Props = PanelProps &
  PhotoSource & {
    target?: string
    identity?: Identity
    saveState: SaveState
    saveProfiles: (profiles: InfluencerProfile[]) => void
    insert: (graph: Graph) => void
  }
type StudioPlan = Exclude<CharacterPlan, { mode: 'scene' }>
type Mode = StudioPlan['mode']
type PromptSource =
  | { kind: 'analysis'; result: NonNullable<ReturnType<typeof referenceResult>>; rows: Trait[] }
  | { kind: 'photos'; appearance: string; assetIds: string[] }

function replaceSourceText(prompt: string, original: string, replacement = '') {
  if (original === replacement) return prompt
  const source = original.split(/\r\n?|\n/)
  const next = replacement ? replacement.split(/\r\n?|\n/) : []
  let end = source.length
  while (end && source[end - 1] === next.at(-1)) {
    end--
    next.pop()
  }
  const lines: (string | undefined)[] = prompt.split(/\r\n?|\n/)
  const available = lines.slice()
  let insertAt: number | undefined
  for (const [i, line] of source.entries()) {
    const index = available.indexOf(line)
    if (index < 0) continue
    available[index] = undefined
    if (i < end) {
      lines[index] = next[i]
      insertAt = index + 1
    } else insertAt ??= index
  }
  if (insertAt !== undefined && next.length > end) lines.splice(insertAt, 0, next.slice(end).join('\n'))
  return lines.filter((line) => line !== undefined).join('\n')
}

function updateTraits(prompt: string, before: Trait[], after: Trait[]) {
  if (prompt === fixedPrompt(before)) return fixedPrompt(after)
  const i = after.findIndex((row, index) => row !== before[index])
  if (i < 0) return prompt
  const original = fixedPrompt([before[i]])
  const replacement = fixedPrompt([after[i]])
  if (!original) return [prompt, replacement].filter(Boolean).join('\n')
  const lines = prompt.split(/\r\n?|\n/)
  const heading = traitHeading(before[i])
  const start = Math.max(
    0,
    lines.findIndex((line) => line.startsWith(heading)),
  )
  const others = before.filter((row, index) => index !== i && row.selected).map(traitHeading)
  const boundary = lines.findIndex(
    (line, index) => index >= start && others.some((text) => line.startsWith(text)),
  )
  const end = boundary < 0 ? lines.length : boundary
  const updated = replaceSourceText(lines.slice(start, end).join('\n'), original, replacement)
  lines.splice(start, end - start, ...(updated ? [updated] : []))
  return lines.join('\n')
}

function GuideList({
  catalog,
  items,
  update,
}: {
  catalog: GuideItem[]
  items: GuideItem[]
  update: (items: GuideItem[]) => void
}) {
  const [group, setGroup] = useState('')
  const [topics] = useState(guideTopics)
  const [query, setQuery] = useState('')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const topic = topics.find((entry) => entry.id === group)
  const guides = topic
    ? topic.ids.map((id) => catalog.find((item) => item.id === id)!)
    : (selectedOnly ? items : catalog).filter((item) => !group || item.group === group)
  const term = query.trim().toLowerCase()
  const visible = guides.filter((item) =>
    [item.id, item.group, item.title].join(' ').toLowerCase().includes(term),
  )
  const hiddenCount = group || term ? items.filter((item) => !visible.includes(item)).length : 0
  const groups = [...new Set(catalog.map((item) => item.group))]
  function preset(ids: string[]) {
    setGroup('')
    setQuery('')
    setSelectedOnly(false)
    update(catalog.filter((item) => ids.includes(item.id)))
  }
  function toggle(item: GuideItem) {
    if (items.includes(item)) return update(items.filter((entry) => entry !== item))
    const order = topic && items.every((entry) => guides.includes(entry)) ? guides : catalog
    update(order.filter((entry) => entry === item || items.includes(entry)))
  }
  return (
    <>
      <div className="character-heading">
        <h3>
          {t('가이드 선택', 'Guide selection')}{' '}
          <small>
            {items.length}/{catalog.length}
          </small>
        </h3>
        <button onClick={() => preset(defaultGuideIds)}>{t('기본 세트', 'Starter set')}</button>
        <button onClick={() => preset(bodyGuideIds)}>{t('J 신체 디테일', 'J body details')}</button>
        <button
          aria-pressed={selectedOnly}
          onClick={() => {
            setGroup('')
            setQuery('')
            setSelectedOnly(!selectedOnly)
          }}
        >
          {t('선택만 보기', 'Selected only')}
        </button>
        <button onClick={() => preset([])}>{t('전체 해제', 'Clear all')}</button>
      </div>
      <div className="row character-filters">
        <select
          aria-label={t('가이드 분류', 'Guide group')}
          value={group}
          onChange={(e) => {
            setGroup(e.target.value)
            if (topics.some((entry) => entry.id === e.target.value)) {
              setSelectedOnly(false)
              setQuery('')
            }
          }}
        >
          <option value="">{t('전체 분류와 주제', 'All groups and topics')}</option>
          <optgroup label={t('주제별 가이드', 'Guide topics')}>
            {topics.map(({ id, title }) => (
              <option key={id} value={id}>
                {id} · {title}
              </option>
            ))}
          </optgroup>
          <optgroup label={t('가이드 분류', 'Guide groups')}>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </optgroup>
        </select>
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={t('가이드 검색', 'Search guides')}
            placeholder={t('코드 또는 이름', 'Code or name')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {topic && (
        <div className="character-topic">
          <p>{topic.hint}</p>
          <button
            onClick={() => {
              setQuery('')
              update(guides)
            }}
          >
            {t('이 주제만 선택', 'Select only this topic')}
          </button>
        </div>
      )}
      {hiddenCount > 0 && (
        <p className="character-filter-note">
          {t(
            `선택한 항목 중 ${hiddenCount}개가 이 목록에 보이지 않습니다.`,
            `This filter hides ${hiddenCount} selected ${hiddenCount === 1 ? 'guide' : 'guides'}.`,
          )}
        </p>
      )}
      <div className="character-guides">
        {!visible.length && <p>{t('일치하는 가이드가 없습니다.', 'No matching guides.')}</p>}
        {visible.map((item) => {
          const checked = items.includes(item)
          return (
            <label key={item.id} title={item.text}>
              <input type="checkbox" checked={checked} onChange={() => toggle(item)} />
              <b>{item.id}</b>
              <span>{item.title}</span>
              <small>{item.ratio}</small>
            </label>
          )
        })}
      </div>
    </>
  )
}

function distinct(ids: string[]) {
  return ids.filter((id, i) => ids.findIndex((other) => photoKey(other) === photoKey(id)) === i)
}

export default function CharacterStudio({
  close,
  feedback,
  insert,
  saveProfiles,
  saveState,
  target,
  identity,
  ...source
}: Props) {
  const [catalog] = useState(guideCatalog)
  const [mode, setMode] = useState<Mode | 'reference'>(identity ? 'guide' : target ? 'reference' : 'create')
  const [reference, setReference] = useState(() => referenceDraft(source.canvas, target))
  const [promptSource, setPromptSource] = useState<PromptSource | undefined>(
    identity && { kind: 'photos', assetIds: identity.assetIds, appearance: identity.prompt },
  )
  const [newScene, setNewScene] = useState(!!identity)
  const [scene, setScene] = useState('')
  const [drafts, setDrafts] = useState<Record<Mode, StudioPlan>>(() => ({
    create: { mode: 'create', prompt: '', references: [], count: 1 },
    change: { mode: 'change', prompt: '', references: [], count: 1 },
    guide: {
      mode: 'guide',
      prompt: identity?.prompt ?? '',
      assetIds: identity?.assetIds ?? [],
      items: catalog.filter((item) => defaultGuideIds.includes(item.id)),
    },
  }))
  const [replaceSource, setReplaceSource] = useState(false)
  const [name, setName] = useState('')
  const [submitted, setSubmitted] = useState<InfluencerProfile>()
  const active = mode === 'reference' ? undefined : drafts[mode]
  const validation = useCharacterPhotos(active ? photoIds(active) : [])
  const saving = !!submitted && saveState === 'saving'
  const saved = !!submitted && saveState === 'saved'
  const retry = !!submitted && typeof saveState === 'object' && saveState.kind !== 'conflict'
  function updateReference(next: typeof reference) {
    if (
      promptSource?.kind === 'analysis' &&
      next.kind === 'review' &&
      next.rows &&
      promptSource.result.id === next.result.id &&
      promptSource.result.raw === next.result.raw &&
      JSON.stringify(promptSource.result.images) === JSON.stringify(next.result.images)
    ) {
      if (reference.kind === 'pick') return setReference({ ...next, rows: promptSource.rows })
      if (next.rows !== promptSource.rows) {
        const guide = drafts.guide
        const prompt = updateTraits(guide.prompt, promptSource.rows, next.rows)
        if (prompt !== guide.prompt) edit({ ...guide, prompt })
        setPromptSource({ ...promptSource, rows: next.rows })
      }
    }
    setReference(next)
  }
  const modes = [
    ['create', t('인물 생성', 'Create character'), UserRoundPlus],
    ['change', t('인물 변경', 'Change character'), UserRoundPen],
    ['reference', t('특징 추출', 'Extract traits'), ScanEye],
    ['guide', t('일관성 가이드', 'Consistency guides'), ScanFace],
  ] as const
  const tabs = (
    <div className="character-modes" role="group" aria-label={t('작업 선택', 'Task')}>
      {modes.map(([key, label, Icon]) => (
        <button
          key={key}
          data-initial-focus={key === mode ? '' : undefined}
          aria-pressed={mode === key}
          onClick={() => setMode(key)}
        >
          <Icon />
          {label}
        </button>
      ))}
    </div>
  )
  if (!active) {
    return (
      <Dialog title={t('캐릭터 스튜디오', 'Character studio')} wide feedback={feedback} close={close}>
        {tabs}
        <ReferenceStudio
          source={source}
          draft={reference}
          update={updateReference}
          catalog={catalog}
          insert={insert}
          customize={
            (submitted && !saved) || reference.kind !== 'review'
              ? undefined
              : (guide) => {
                  if (!reference.rows) return
                  setMode('guide')
                  if (promptSource?.kind === 'analysis' && promptSource.rows === reference.rows) {
                    setDrafts({ ...drafts, guide: { ...guide, prompt: drafts.guide.prompt } })
                    return
                  }
                  setSubmitted(undefined)
                  setName('')
                  setPromptSource({ kind: 'analysis', result: reference.result, rows: reference.rows })
                  setNewScene(false)
                  setScene('')
                  setDrafts({ ...drafts, guide })
                }
          }
        />
      </Dialog>
    )
  }
  const plan = active
  const base = plan.mode === 'change' ? plan.source : undefined
  const pickingSource = plan.mode === 'change' && (!base || replaceSource)
  const references = plan.mode === 'guide' ? plan.assetIds : plan.references.map((ref) => ref.assetId)
  const limit = plan.mode === 'create' ? 16 : 15
  const output: CharacterPlan =
    plan.mode === 'guide' && newScene
      ? { mode: 'scene', prompt: plan.prompt, assetIds: plan.assetIds, scene }
      : plan
  const issue = validation.issue || characterIssue(output)
  const requests = output.mode === 'guide' ? output.items.length : 1
  const images = 'count' in output ? output.count : requests
  const title =
    mode === 'create'
      ? t('인물 설명', 'Character description')
      : mode === 'change'
        ? t('변경 지시', 'Change instructions')
        : t('고정 프롬프트', 'Fixed prompt')
  const hint =
    mode === 'create'
      ? t('새 인물의 외형과 분위기를 설명하세요.', 'Describe the new character’s appearance and mood.')
      : mode === 'change'
        ? t('유지할 특징과 바꿀 부분을 구체적으로 적으세요.', 'Describe what to keep and what to change.')
        : t(
            '모든 가이드에서 유지할 얼굴, 헤어스타일, 체형을 적으세요.',
            'Describe the face, hair and build to keep across all guides.',
          )

  function edit(next: StudioPlan) {
    setDrafts({ ...drafts, [next.mode]: next })
    if (next.mode === 'guide' && saved) {
      setName('')
      setSubmitted(undefined)
    }
  }
  function changeSource(id?: string) {
    if (plan.mode !== 'change') return
    if (!base) edit({ ...plan, source: id })
    else if (id !== base) edit({ mode: 'change', source: id, references: [], prompt: '', count: 1 })
    setReplaceSource(false)
  }
  function toggle(id: string) {
    const selected = references.find((assetId) => photoKey(assetId) === photoKey(id))
    if (plan.mode === 'guide') {
      const assetIds = selected ? references.filter((key) => key !== selected) : [...references, id]
      const remaining = new Set(assetIds.map(photoKey))
      let prompt = plan.prompt
      if (
        promptSource &&
        (promptSource.kind === 'analysis' ||
          !promptSource.assetIds.some((key) => remaining.has(photoKey(key))))
      ) {
        const original =
          promptSource.kind === 'analysis' ? fixedPrompt(promptSource.rows) : promptSource.appearance
        prompt = replaceSourceText(prompt, original)
        setPromptSource(undefined)
      }
      edit({ ...plan, assetIds, prompt })
      if (!assetIds.length && !submitted) setName('')
    } else {
      edit({
        ...plan,
        references: selected
          ? plan.references.filter((ref) => ref.assetId !== selected)
          : [...plan.references, { assetId: id, detail: '' }],
      })
    }
  }
  const duplicate = source.profiles.some(
    (profile) => profile.id !== submitted?.id && profile.name === name.trim(),
  )
  const conflict = typeof saveState === 'object' && saveState.kind === 'conflict'
  const canSave =
    !saving &&
    !saved &&
    !conflict &&
    !duplicate &&
    !!name.trim() &&
    !!validation.photos &&
    plan.prompt.length <= 2048
  function save() {
    if (plan.mode !== 'guide' || !canSave) return
    const profile = {
      id: submitted?.id ?? uid(),
      name: name.trim(),
      assetIds: plan.assetIds,
      appearance: plan.prompt,
    }
    saveProfiles(
      submitted
        ? source.profiles.map((p) => (p.id === profile.id ? profile : p))
        : [...source.profiles, profile],
    )
    setSubmitted(profile)
    if (promptSource?.kind !== 'analysis') setPromptSource({ kind: 'photos', ...profile })
  }
  return (
    <Dialog title={t('캐릭터 스튜디오', 'Character studio')} wide feedback={feedback} close={close}>
      {tabs}
      <div className="character-studio">
        <PhotoPicker
          {...source}
          savingProfile={plan.mode === 'guide' && saving}
          disableProfileApply={!!submitted && !saved}
          selected={pickingSource ? (base ? [base] : []) : references}
          excluded={pickingSource ? references : base ? [base] : []}
          limit={limit}
          choose={pickingSource ? changeSource : toggle}
          applyProfile={
            plan.mode === 'guide'
              ? (profile) => {
                  setName('')
                  setSubmitted(undefined)
                  setPromptSource({ kind: 'photos', ...profile })
                  edit({ ...plan, assetIds: distinct(profile.assetIds), prompt: profile.appearance })
                }
              : undefined
          }
        >
          {plan.mode === 'change' && (
            <div className="character-switch" role="group" aria-label={t('사진 용도', 'Photo role')}>
              <button aria-pressed={pickingSource} onClick={() => setReplaceSource(true)}>
                {t('원본 사진', 'Source photo')}
              </button>
              <button aria-pressed={!pickingSource} disabled={!base} onClick={() => setReplaceSource(false)}>
                {t('참고 사진', 'References')}
              </button>
            </div>
          )}
        </PhotoPicker>
        <section key={mode} className="character-editor">
          {plan.mode === 'change' && (
            <div className="character-base">
              {base ? <Thumb id={base} /> : <ScanFace aria-hidden />}
              <div>
                <h3>{t('변경할 인물', 'Character to change')}</h3>
                <p>
                  {base
                    ? t(
                        '원본을 교체하면 참고 사진과 변경 지시가 초기화됩니다.',
                        'Replacing the source clears references and instructions.',
                      )
                    : t('먼저 원본 사진 한 장을 선택하세요.', 'Choose one source photo first.')}
                </p>
              </div>
              {base && (
                <button
                  className="icon"
                  aria-label={t('원본 사진 제거', 'Remove source photo')}
                  onClick={() => changeSource()}
                >
                  <X />
                </button>
              )}
            </div>
          )}
          <h3>
            {plan.mode === 'guide'
              ? t('확정한 인물 사진', 'Approved portraits')
              : t('참고 사진', 'Reference photos')}{' '}
            <small>
              {references.length}/{limit}
            </small>
          </h3>
          <p>
            {plan.mode === 'guide'
              ? t(
                  '같은 인물로 확정한 사진만 선택하세요.',
                  'Choose only approved photos of the same character.',
                )
              : plan.mode === 'change'
                ? t(
                    '원본과 다른 사진에서 가져올 특징을 적으세요.',
                    'Describe which traits to take from the other photos.',
                  )
                : t(
                    '사진을 여러 장 선택하고 각 사진에서 가져올 특징을 적으세요.',
                    'Choose several photos and describe which traits to take from each.',
                  )}
          </p>
          {plan.mode === 'guide' && promptSource?.kind === 'analysis' && (
            <p>
              {t(
                '원본을 변경하면 추출한 문장이 초기화됩니다.',
                'Changing these photos clears the extracted prompt.',
              )}
            </p>
          )}
          {!references.length ? (
            <div className="character-placeholder">
              <Images aria-hidden />
              {plan.mode === 'guide'
                ? t('확정한 사진을 선택하세요.', 'Choose approved portraits.')
                : t('참고 사진을 선택하세요.', 'Choose reference photos.')}
            </div>
          ) : plan.mode === 'guide' ? (
            <div className="character-approved">
              {references.map((id, i) => (
                <button
                  key={id}
                  aria-label={t(`확정 사진 ${i + 1} 제거`, `Remove approved photo ${i + 1}`)}
                  disabled={saving}
                  onClick={() => toggle(id)}
                >
                  <Thumb id={id} />
                  <X />
                </button>
              ))}
            </div>
          ) : (
            <div className="character-refs">
              {plan.references.map(({ assetId, detail }, i) => (
                <div className="row" key={assetId}>
                  <Thumb id={assetId} />
                  <label>
                    <b>{t(`사진 ${i + 1}`, `Photo ${i + 1}`)}</b>
                    <input
                      aria-label={t(`사진 ${i + 1} 세부 지시`, `Photo ${i + 1} details`)}
                      value={detail}
                      maxLength={300}
                      placeholder={t(
                        '예) 눈매와 앞머리만 참고 (선택)',
                        'e.g. Eye shape and bangs only (optional)',
                      )}
                      onChange={(e) =>
                        edit({
                          ...plan,
                          references: plan.references.map((ref) =>
                            ref.assetId === assetId ? { ...ref, detail: e.target.value } : ref,
                          ),
                        })
                      }
                    />
                  </label>
                  <button
                    className="icon"
                    aria-label={t(`사진 ${i + 1} 제거`, `Remove photo ${i + 1}`)}
                    onClick={() => toggle(assetId)}
                  >
                    <X />
                  </button>
                </div>
              ))}
            </div>
          )}
          <label className="character-prompt">
            {title} <small>{plan.mode === 'change' ? t('필수', 'Required') : t('선택', 'Optional')}</small>
            <textarea
              aria-label={title}
              placeholder={hint}
              maxLength={2048}
              rows={plan.mode === 'guide' ? 2 : 3}
              readOnly={plan.mode === 'guide' && saving}
              value={plan.prompt}
              onChange={(e) => edit({ ...plan, prompt: e.target.value })}
            />
          </label>
          {plan.mode === 'guide' ? (
            <>
              <div className="row character-save">
                <input
                  aria-label={t('프로필 이름', 'Profile name')}
                  placeholder={t('새 프로필 이름', 'New profile name')}
                  maxLength={128}
                  value={saved ? '' : name}
                  readOnly={saving}
                  onChange={(e) => {
                    setName(e.target.value)
                    if (saved) setSubmitted(undefined)
                  }}
                />
                <button disabled={!canSave} onClick={save}>
                  {retry ? t('저장 다시 시도', 'Retry save') : t('새 프로필 저장', 'Save new profile')}
                </button>
              </div>
              {duplicate && (
                <p role="alert">{t('이미 사용 중인 이름입니다.', 'That profile name is already in use.')}</p>
              )}
              {saving && <p role="status">{t('프로필 저장 중…', 'Saving profile…')}</p>}
              {saved && submitted.appearance === plan.prompt && (
                <p role="status">
                  {t(`‘${submitted.name}’ 프로필을 저장했습니다.`, `Saved profile “${submitted.name}”.`)}
                </p>
              )}
              {typeof saveState === 'object' && <p role="alert">{saveState.message}</p>}
              <div
                className="character-switch"
                role="group"
                aria-label={t('레퍼런스 용도', 'Use references for')}
              >
                <button aria-pressed={!newScene} onClick={() => setNewScene(false)}>
                  {t('가이드 제작', 'Make guides')}
                </button>
                <button aria-pressed={newScene} onClick={() => setNewScene(true)}>
                  {t('같은 인물로 새 장면', 'New scene with this character')}
                </button>
              </div>
              {newScene ? (
                <label className="character-prompt">
                  {t('새 장면 설명', 'Scene description')}
                  <textarea
                    aria-label={t('새 장면 설명', 'Scene description')}
                    rows={3}
                    maxLength={2048}
                    placeholder={t(
                      '예) 카페 창가에서 흰 셔츠를 입고 책을 읽는 모습, 오후 자연광',
                      'e.g. Reading by a café window in a white shirt, natural afternoon light',
                    )}
                    value={scene}
                    onChange={(e) => setScene(e.target.value)}
                  />
                  <small>
                    {t(
                      '장면 설명은 프로필에 저장되지 않습니다.',
                      'The scene is separate from your saved profile.',
                    )}
                  </small>
                </label>
              ) : (
                <GuideList
                  catalog={catalog}
                  items={plan.items}
                  update={(items) => edit({ ...plan, items })}
                />
              )}
            </>
          ) : (
            <>
              <div className="row character-count">
                <h3>{t('후보 수', 'Candidates')}</h3>
                <div className="character-switch" role="group" aria-label={t('후보 수', 'Candidates')}>
                  {[1, 2, 3].map((count) => (
                    <button
                      key={count}
                      aria-pressed={count === plan.count}
                      onClick={() => edit({ ...plan, count })}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>
              {plan.mode === 'create' ? (
                <section className="character-intro">
                  <h3>{t('인물 생성 가이드', 'Character creation guide')}</h3>
                  <ol>
                    <li>
                      {t(
                        '사진마다 가져올 특징을 적으세요. 예를 들어 첫 사진에서는 눈매를, 둘째 사진에서는 턱선을 고릅니다.',
                        'Choose a feature from each photo, such as the eyes from the first and the jawline from the second.',
                      )}
                    </li>
                    <li>
                      {t(
                        '노드를 추가하고 캔버스에서 실행한 뒤 후보 한 명을 고르세요.',
                        'Add the nodes, run the generator on the canvas and choose one candidate.',
                      )}
                    </li>
                    <li>
                      {t(
                        '일관성 가이드에서 그 인물의 사진만 선택하세요. 전체 분류와 주제를 열고 01 · 얼굴 기준과 02 · 체형 기준부터 확인하세요.',
                        'In Consistency guides, select only photos of that person. Open All groups and topics and start with 01 · Face references and 02 · Body references.',
                      )}
                    </li>
                  </ol>
                </section>
              ) : (
                <p>
                  {t(
                    '캔버스에서 생성한 뒤 이곳으로 돌아와 선택한 결과로 일관성 가이드를 만드세요.',
                    'Run the generator on the canvas, then return here to make consistency guides from your chosen result.',
                  )}
                </p>
              )}
            </>
          )}
        </section>
      </div>
      <footer className="character-actions">
        <div role="status">
          <strong>
            {t(
              `실행 시 요청 ${requests}회 · 이미지 ${images}장`,
              `On run · ${requests} request${requests === 1 ? '' : 's'} · ${images} image${images === 1 ? '' : 's'}`,
            )}
          </strong>
          <p>
            {issue ||
              t(
                '노드를 추가한 뒤 캔버스에서 실행을 승인하세요.',
                'Add the nodes, then approve the run on the canvas.',
              )}
            {validation.retry && (
              <button onClick={validation.retry}>{t('사진 다시 확인', 'Check photos again')}</button>
            )}
          </p>
        </div>
        <button
          className="solid"
          disabled={!!issue}
          onClick={() => insert(characterGraph(output, validation.photos?.[0]))}
        >
          <Plus />
          {output.mode === 'scene' ? t('새 장면 노드 추가', 'Add scene nodes') : t('노드 추가', 'Add nodes')}
        </button>
      </footer>
    </Dialog>
  )
}
