import { useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { requestPreview } from '../../shared/graph/engine'
import { promptTokens } from '../../shared/graph/mentions'
import { t } from '../../shared/i18n'
import type { Graph, Phase } from '../../shared/model'
import { download } from '../api'
import { guideResult } from '../canvas/blocks/context'
import { matchesRequest, type Identity } from './graph'
import { pageForShot, sheetCell, sheetLayout } from './sheetLayout'
import './sheet.css'

type Props = {
  canvas: Graph
  target: string
  phase: Record<string, Phase>
  reuse: (identity: Identity) => void
}

function guideShots(canvas: Graph, target: string, phase: Record<string, Phase>) {
  function source(id: string) {
    const incoming = canvas.edges.filter((edge) => edge.target === id)
    return incoming.length === 1 ? incoming[0].source : undefined
  }
  const prompt = source(target)
  const shared = canvas.nodes.find((node) => node.id === prompt)?.data
  if (shared?.kind !== 'prompt') return
  const { images } = requestPreview(canvas, target)
  if (!images.length) return
  const expected = JSON.stringify(images)
  const shots = canvas.nodes.flatMap(({ id, data }) => {
    const assetId = guideResult(data, phase[id])
    if (!assetId || source(id) !== prompt) return []
    const shot = requestPreview(canvas, id)
    if (shot.count !== 1 || JSON.stringify(shot.images) !== expected) return []
    if (data.signature && !matchesRequest(data.signature, 'generate', shot)) return []
    return [{ id, assetId, title: data.title }]
  })
  const traits = promptTokens(shared)
    .map(({ id, text }) => (id ? '' : text))
    .join('')
  return { shots, traits }
}

function savePng(images: HTMLImageElement[], columns: number, rows: number, filename: string) {
  const canvas = document.createElement('canvas')
  const cellWidth = 768
  const cellHeight = 1080
  const margin = 24
  const caption = 60
  const width = cellWidth - 2 * margin
  const height = cellHeight - 2 * margin - caption
  canvas.width = columns * cellWidth
  canvas.height = rows * cellHeight
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#222226'
  ctx.font = '600 36px -apple-system, "Noto Sans KR", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  images.forEach((image, i) => {
    const { column, row } = sheetCell(i, columns)
    const x = column * cellWidth + margin
    const y = row * cellHeight + margin
    const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight)
    const w = image.naturalWidth * fit
    const h = image.naturalHeight * fit
    ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h)
    ctx.fillText(image.alt, x + width / 2, y + height + caption / 2, width)
  })
  const link = document.createElement('a')
  link.download = filename
  link.href = canvas.toDataURL('image/png')
  link.click()
}

export default function ReferenceSheet({ canvas, target, phase, reuse }: Props) {
  const guide = useMemo(() => guideShots(canvas, target, phase), [canvas, target, phase])
  const { shots, traits } = guide ?? { shots: [], traits: '' }
  const targetIndex = shots.findIndex((shot) => shot.id === target)
  const [chosen, setChosen] = useState(() => new Map([[target, shots[targetIndex]?.assetId]]))
  const ids = shots.filter(({ id, assetId }) => chosen.get(id) === assetId).map((shot) => shot.assetId)
  const [requested, setRequested] = useState<number>()
  const grid = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'failed' | 'ready'>('loading')
  if (targetIndex < 0)
    return (
      <p role="alert">
        {t(
          '기준 사진과 연결된 가이드의 최신 결과를 선택하세요.',
          'Select a current result from a guide connected to the source photos.',
        )}
      </p>
    )
  const { pages, page, start, end, columns, rows } = sheetLayout(
    shots.length,
    requested ?? pageForShot(targetIndex),
  )
  const visible = shots.slice(start, end)

  function showPage(next: number) {
    setStatus('loading')
    setRequested(next)
  }

  function originals() {
    const images = Array.from(grid.current!.querySelectorAll('img'))
    if (images.some((image) => image.complete && !image.naturalWidth)) return setStatus('failed')
    if (images.some((image) => !image.complete)) return setStatus('loading')
    setStatus('ready')
    return images
  }

  function save() {
    const images = originals()
    if (!images) return
    const suffix = pages > 1 ? '-' + (page + 1) : ''
    savePng(images, columns, rows, 'nodeloom-character' + suffix + '.png')
  }

  return (
    <div className="character-sheet">
      <p>
        {t(
          '얼굴과 체형이 일치하는 컷을 골라 새 장면의 레퍼런스로 사용하세요. PNG에는 이 페이지의 모든 컷이 들어갑니다.',
          'Pick consistent face and body views for a new scene. The PNG includes all views on this page.',
        )}
      </p>
      <div className="sheet-grid" ref={grid} style={{ '--columns': columns } as CSSProperties}>
        {visible.map(({ id, title, assetId }) => (
          <figure key={id}>
            <img
              key={assetId}
              src={'/api/assets/' + encodeURIComponent(assetId)}
              alt={title}
              onLoad={originals}
              onError={originals}
            />
            <figcaption>
              <label>
                <input
                  type="checkbox"
                  checked={chosen.get(id) === assetId}
                  disabled={ids.length >= 15 && chosen.get(id) !== assetId}
                  onChange={(event) => {
                    const next = new Map(chosen)
                    if (event.target.checked) next.set(id, assetId)
                    else next.delete(id)
                    setChosen(next)
                  }}
                />
                <span>{title}</span>
              </label>
              <button
                title={t('원본 저장', 'Save original')}
                aria-label={t(title + ' 원본 저장', 'Save original · ' + title)}
                onClick={() => download(assetId)}
              >
                <Download />
              </button>
            </figcaption>
          </figure>
        ))}
      </div>
      <footer>
        {status === 'failed' ? (
          <span role="alert">{t('원본을 열 수 없습니다.', 'Could not open an original image.')}</span>
        ) : (
          <span role="status">
            {status === 'loading'
              ? t('원본을 불러오는 중…', 'Loading originals…')
              : t(
                  `완료한 가이드 ${shots.length}컷`,
                  shots.length === 1 ? '1 completed guide' : `${shots.length} completed guides`,
                )}
          </span>
        )}
        {pages > 1 && (
          <div className="row">
            <button
              disabled={page === 0}
              aria-label={t('이전 페이지', 'Previous page')}
              onClick={() => showPage(page - 1)}
            >
              <ChevronLeft />
            </button>
            {page + 1} / {pages}
            <button
              disabled={page === pages - 1}
              aria-label={t('다음 페이지', 'Next page')}
              onClick={() => showPage(page + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        <button disabled={status !== 'ready'} onClick={save}>
          <Download />
          {pages > 1
            ? t('이 페이지 PNG 저장', 'Save page as PNG')
            : t('PNG 비교표 저장', 'Save contact sheet as PNG')}
        </button>
        <button
          className="solid"
          disabled={!ids.length}
          onClick={() => reuse({ assetIds: ids, prompt: traits })}
        >
          {t(`새 장면에 사용 · ${ids.length}/15`, `Use in new scene · ${ids.length}/15`)}
          <ArrowRight />
        </button>
      </footer>
    </div>
  )
}
