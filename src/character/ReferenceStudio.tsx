import { Download, Images, Plus } from 'lucide-react'
import { useState } from 'react'
import { photoKey } from '../../shared/graph/campaign'
import { t } from '../../shared/i18n'
import type { Graph } from '../../shared/model'
import type { GuideItem } from './catalog'
import { characterGraph, characterIssue, type CharacterPlan } from './graph'
import { PhotoPicker, Thumb, type PhotoSource } from './PhotoPicker'
import {
  decodeTraits,
  fixedPrompt,
  label,
  referenceGraph,
  referenceMarkdown,
  referenceResult,
  statusLabel,
  type Trait,
} from './reference'
import { useCharacterPhotos } from './useCharacterPhotos'

const face = ['F00', 'L45', 'R45', 'L90', 'R90']
const body = ['J01', 'J02', 'J03']
const combined = [...face, ...body]

type Guide = Extract<CharacterPlan, { mode: 'guide' }>
type Result = NonNullable<ReturnType<typeof referenceResult>>
type Draft =
  | { kind: 'pick'; images: string[]; unavailable?: boolean }
  | { kind: 'review'; result: Result; rows?: Trait[]; shots: string[] }

function Evidence({ images }: { images: string[] }) {
  const [active, select] = useState(0)
  return (
    <>
      <div className="character-approved">
        {images.map((id, i) => (
          <button
            key={id}
            aria-pressed={active === i}
            aria-label={t(`원본 사진 ${i + 1} 보기`, `View source photo ${i + 1}`)}
            onClick={() => select(i)}
          >
            <Thumb id={id} />
            <b>{i + 1}</b>
          </button>
        ))}
      </div>
      <img
        className="reference-preview"
        src={'/api/assets/' + encodeURIComponent(images[active])}
        alt={t(`원본 사진 ${active + 1}`, `Source photo ${active + 1}`)}
      />
    </>
  )
}

export function referenceDraft(graph: Graph, id?: string): Draft {
  const node = id && graph.nodes.find((node) => node.id === id)
  const result = node && referenceResult(graph, node)
  return result
    ? { kind: 'review', result, rows: decodeTraits(result.raw, result.images.length), shots: combined }
    : { kind: 'pick', images: [], unavailable: !!id }
}

function download(rows: Trait[]) {
  const link = document.createElement('a')
  link.download = 'character-reference.md'
  link.href = URL.createObjectURL(
    new Blob([referenceMarkdown(rows)], { type: 'text/markdown;charset=utf-8' }),
  )
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

type Props = {
  source: PhotoSource
  draft: Draft
  update: (draft: Draft) => void
  catalog: GuideItem[]
  insert: (graph: Graph) => void
  customize?: (guide: Guide) => void
}

export function ReferenceStudio({ source, draft, update, catalog, insert, customize }: Props) {
  const images = draft.kind === 'pick' ? draft.images : draft.result.images
  const validation = useCharacterPhotos(images)
  const status = validation.issue && (
    <p role="status">
      {validation.issue}
      {validation.retry && (
        <button onClick={validation.retry}>{t('사진 다시 확인', 'Check photos again')}</button>
      )}
    </p>
  )
  if (draft.kind === 'pick') {
    const results = source.canvas.nodes
      .flatMap((node) => referenceResult(source.canvas, node) ?? [])
      .reverse()
    function choose(id: string) {
      const selected = images.find((image) => photoKey(image) === photoKey(id))
      update({
        kind: 'pick',
        images: selected ? images.filter((image) => image !== selected) : [...images, id],
      })
    }
    return (
      <>
        <div className="character-studio">
          <PhotoPicker
            {...source}
            selected={images}
            excluded={[]}
            limit={15}
            choose={choose}
            savingProfile={false}
            disableProfileApply
          />
          <section className="character-editor">
            <h3>
              {t('한 인물의 원본 사진', 'Source photos of one character')} <small>{images.length}/15</small>
            </h3>
            <p>
              {t(
                '같은 성인 한 명의 정면·옆면·전신을 고르세요. 분석 후 얼굴과 전신을 각도별 이미지로 만들 수 있습니다.',
                'Choose front, side and full-length photos of the same adult. After analysis, create face and full-body guides from multiple angles.',
              )}
            </p>
            <div className="character-approved">
              {images.map((id, i) => (
                <button
                  key={id}
                  aria-label={t(`사진 ${i + 1} 제거`, `Remove photo ${i + 1}`)}
                  onClick={() => choose(id)}
                >
                  <Thumb id={id} />
                  <b>{i + 1} ×</b>
                </button>
              ))}
            </div>
            {draft.unavailable && (
              <p role="alert">
                {t(
                  '입력 또는 분석 지시가 바뀌었습니다. 원본을 선택해 다시 분석하세요.',
                  'Inputs or instructions changed. Choose the originals and analyze again.',
                )}
              </p>
            )}
            {!!results.length && (
              <>
                <div className="character-heading">
                  <h3>{t('캔버스의 분석 결과', 'Canvas analyses')}</h3>
                </div>
                {results.map(({ id, images }, i) => (
                  <button
                    key={id}
                    className="reference-result"
                    onClick={() => update(referenceDraft(source.canvas, id))}
                  >
                    <Images size={16} />
                    {t(
                      `결과 ${results.length - i} · 원본 ${images.length}장`,
                      `Result ${results.length - i} · ${images.length} sources`,
                    )}
                    <Thumb id={images[0]} />
                  </button>
                ))}
              </>
            )}
          </section>
        </div>
        <footer className="character-actions">
          <div>
            <strong>{t('실행 시 분석 1회', 'On run · 1 analysis')}</strong>
            {status || (
              <p>
                {t(
                  '캔버스에서 이미지 분석을 승인한 뒤 ‘추출한 특징 검토’를 여세요.',
                  'Approve Analyze image on the canvas, then open Review extracted traits.',
                )}
              </p>
            )}
          </div>
          <button
            className="solid"
            disabled={!validation.photos}
            onClick={() => insert(referenceGraph(images))}
          >
            <Plus />
            {t('분석 노드 추가', 'Add analysis node')}
          </button>
        </footer>
      </>
    )
  }

  const { rows, shots, result } = draft
  const node = source.canvas.nodes.find((node) => node.id === result.id)
  const current = node && referenceResult(source.canvas, node)
  const matches = current?.raw === result.raw && JSON.stringify(current.images) === JSON.stringify(images)
  const back = (
    <button onClick={() => update({ kind: 'pick', images: matches ? images : [] })}>
      {t('사진 다시 선택', 'Choose photos again')}
    </button>
  )
  if (!matches || !rows || !validation.photos)
    return (
      <>
        <div className="character-studio">
          <section className="character-editor">
            {status || (
              <p role="alert">
                {matches
                  ? t(
                      '분석 결과를 읽을 수 없습니다. 캔버스의 분석 노드에서 ‘다시 생성’을 누르세요.',
                      'Unreadable analysis. Choose Regenerate on the analysis node.',
                    )
                  : t(
                      '분석 결과가 바뀌었습니다. 사진을 다시 선택하세요.',
                      'The analysis changed. Choose the photos again.',
                    )}
              </p>
            )}
          </section>
        </div>
        <footer className="character-actions">{back}</footer>
      </>
    )
  const items = catalog.filter((item) => shots.includes(item.id))
  const prompt = fixedPrompt(rows)
  const guide: Guide = { mode: 'guide', assetIds: images, prompt, items }
  const issue =
    characterIssue(guide) ||
    (!prompt && t('고정할 특징을 하나 이상 선택하세요.', 'Select at least one fixed trait.'))
  const suggestions = rows.filter((row) => row.suggestion !== undefined)
  const actionable = suggestions.length > 0 || rows.some((row) => row.status === 'observed')
  const presets = [
    { name: t('얼굴', 'Face'), ids: face },
    { name: t('전신', 'Full body'), ids: body },
    { name: t('얼굴 + 전신', 'Face + body'), ids: combined },
  ]
  const invalid = rows.some((row) => row.status === 'invalid')
  function edit(row: Trait, change: Partial<Trait>) {
    if (draft.kind === 'review')
      update({ ...draft, rows: draft.rows?.map((item) => (item === row ? { ...item, ...change } : item)) })
  }
  function field(row: Trait, suggestion = false) {
    const name = (suggestion ? t('추정 제안 · ', 'Suggested · ') : '') + label(row.key)
    const selectable = suggestion || row.status === 'observed'
    const value = suggestion ? row.suggestion : row.text
    return (
      <div key={row.key} className="reference-field" data-status={suggestion ? 'suggestion' : row.status}>
        <label>
          {selectable && (
            <input
              type="checkbox"
              checked={row.selected}
              disabled={!value?.trim()}
              onChange={(e) => edit(row, { selected: e.target.checked })}
            />
          )}
          {name}
        </label>
        <small>
          {statusLabel(row.status)}
          {row.photos.length ? ' · ' + t('사진 ', 'Photos ') + row.photos.join(', ') : ''}
        </small>
        {selectable ? (
          <textarea
            aria-label={name}
            rows={2}
            value={value}
            onChange={(e) => {
              const next = e.target.value
              edit(row, {
                ...(suggestion ? { suggestion: next } : { text: next }),
                selected: !!next.trim() && row.selected,
              })
            }}
          />
        ) : (
          row.text && <p>{row.text}</p>
        )}
      </div>
    )
  }
  return (
    <>
      <div className="character-studio">
        <section className="character-photos reference-sources">
          <div className="character-import">
            <h3>{t('분석 원본', 'Originals')}</h3>
            {back}
          </div>
          <Evidence key={result.id} images={images} />
          <h3>
            {t('고정 프롬프트', 'Fixed prompt')} <small>{prompt.length}/2048</small>
          </h3>
          <textarea aria-label={t('고정 프롬프트', 'Fixed prompt')} readOnly rows={7} value={prompt} />
          <p>
            {t(
              '창을 닫기 전에 수정한 특징을 프로필로 저장하거나 가이드에 적용하세요.',
              'Save your edits to a profile or apply them to guides before closing.',
            )}
          </p>
          <button disabled={!customize || !prompt || prompt.length > 2048} onClick={() => customize?.(guide)}>
            {t('프로필 저장 및 가이드 맞춤 설정', 'Save profile or customize guides')}
          </button>
          <button onClick={() => download(rows)}>
            <Download size={15} />
            {t('Markdown 내려받기', 'Download Markdown')}
          </button>
        </section>
        <section className="character-editor">
          <h3>
            {t('각도별 이미지 가이드', 'Multi-angle image guides')}{' '}
            <small>
              {items.length}/{combined.length}
            </small>
          </h3>
          <p>
            {t(
              '얼굴 정면·좌우 45°와 90° / 전신 정면·옆면·뒷면',
              'Face front, left and right at 45° and 90° / Full body front, side and back',
            )}
          </p>
          <div className="character-switch reference-presets">
            {presets.map(({ name, ids }) => (
              <button
                key={name}
                aria-pressed={shots.length === ids.length && ids.every((id) => shots.includes(id))}
                onClick={() => update({ ...draft, shots: ids })}
              >
                {name} · {ids.length}
              </button>
            ))}
          </div>
          <div className="character-guides reference-angles">
            {catalog
              .filter((item) => combined.includes(item.id))
              .map(({ id, title }) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={shots.includes(id)}
                    onChange={() =>
                      update({
                        ...draft,
                        shots: shots.includes(id) ? shots.filter((shot) => shot !== id) : [...shots, id],
                      })
                    }
                  />
                  <b>{id}</b>
                  {title}
                </label>
              ))}
          </div>
          <div className="character-heading">
            <h3>
              {t('추정 제안', 'Suggested')} <small>{suggestions.length}</small>
            </h3>
          </div>
          <p>
            {t(
              '확인하기 어려운 부분의 가상 설정입니다. 선택한 제안만 고정합니다.',
              'These are fictional choices for uncertain traits. Only checked suggestions are fixed.',
            )}
          </p>
          {suggestions.map((row) => field(row, true))}
          {invalid && (
            <p role="alert">
              {t(
                '근거가 잘못된 항목은 제외했습니다. 분석 노드에서 다시 생성할 수 있습니다.',
                'Invalid evidence was excluded. Regenerate on the analysis node to retry.',
              )}
            </p>
          )}
          <details className="reference-details">
            <summary>{t('관찰 내용과 근거 사진 검토', 'Review observations and evidence')}</summary>
            {rows.map((row) => field(row))}
          </details>
        </section>
      </div>
      <footer className="character-actions">
        <div role="status">
          <strong>
            {t(
              `실행 시 요청 ${items.length}회 · 이미지 ${items.length}장`,
              items.length === 1
                ? 'On run · 1 request · 1 image'
                : `On run · ${items.length} requests · ${items.length} images`,
            )}
          </strong>
          <p>
            {!actionable
              ? t(
                  '고정할 내용이 없습니다. 다른 사진을 추가해 다시 분석하세요.',
                  'No usable traits. Add another photo and analyze again.',
                )
              : issue ||
                t(
                  '캔버스에 추가한 뒤 생성을 별도로 승인하세요.',
                  'Approve generation separately on the canvas.',
                )}
          </p>
        </div>
        <button className="solid" disabled={!!issue} onClick={() => insert(characterGraph(guide))}>
          <Plus />
          {t('이미지 가이드 추가', 'Add image guides')}
        </button>
      </footer>
    </>
  )
}
