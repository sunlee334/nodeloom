import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Download, RotateCcw, Undo2 } from 'lucide-react'
import { t } from '../../shared/i18n'
import { compose, type Mask } from './compose'

const center = { x: 50, y: 50, size: 34 }
const formats = [
  { height: 1350, ratio: '4:5' },
  { height: 1920, ratio: '9:16' },
]

function point(e: PointerEvent<HTMLCanvasElement>) {
  const canvas = e.currentTarget
  const bounds = canvas.getBoundingClientRect()
  return {
    x: Math.round(((e.clientX - bounds.left) / bounds.width) * canvas.width),
    y: Math.round(((e.clientY - bounds.top) / bounds.height) * canvas.height),
  }
}

function rectangle(origin: Mask, e: PointerEvent<HTMLCanvasElement>) {
  const { x, y } = point(e)
  return {
    x: Math.min(origin.x, x),
    y: Math.min(origin.y, y),
    width: Math.abs(x - origin.x),
    height: Math.abs(y - origin.y),
  }
}

function slider(name: string, value: number, change: (v: number) => void, min = 0) {
  return (
    <label className="ad-slider">
      {name}
      <input
        aria-label={name}
        type="range"
        min={min}
        max="100"
        value={value}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
      <span>{value}%</span>
    </label>
  )
}

type Props = { artwork: string; product: string; children: ReactNode }
type Source = HTMLImageElement | null | undefined

export function ExportPreview({ artwork, product, children }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [base, setBase] = useState<Source>()
  const [layer, setLayer] = useState<Source>()
  const [height, setHeight] = useState(1350)
  const [crop, setCrop] = useState(50)
  const [overlay, setOverlay] = useState(false)
  const [placement, setPlacement] = useState(center)
  const [masks, setMasks] = useState<Mask[]>([])
  const [drag, setDrag] = useState<Mask>()
  const ready = !!base && (!overlay || !!layer)
  const failed = base === null || (overlay && layer === null)
  const editable = ready && overlay
  const overlayImage = overlay ? layer : undefined
  useLayoutEffect(() => {
    const target = canvas.current
    if (!base || !target || !ready) return
    compose(target, base, crop, overlayImage ?? undefined, placement, masks)
    if (drag) {
      const ctx = target.getContext('2d')!
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 4
      ctx.strokeRect(drag.x, drag.y, drag.width, drag.height)
    }
  }, [base, overlayImage, crop, ready, height, placement, masks, drag])

  function download() {
    const link = document.createElement('a')
    link.download = 'nodeloom-1080x' + height + '.png'
    link.href = canvas.current!.toDataURL('image/png')
    link.click()
  }
  return (
    <div className="ad-review">
      <section className="ad-proof">
        <img
          hidden
          src={'/api/assets/' + encodeURIComponent(artwork)}
          alt=""
          onLoad={(e) => setBase(e.currentTarget)}
          onError={() => setBase(null)}
        />
        {product && (
          <img
            hidden
            src={'/api/assets/' + encodeURIComponent(product)}
            alt=""
            onLoad={(e) => setLayer(e.currentTarget)}
            onError={() => setLayer(null)}
          />
        )}
        <div className="ad-format">
          {formats.map((f) => (
            <button
              key={f.height}
              aria-pressed={f.height === height}
              onClick={() => {
                if (f.height !== height) {
                  setHeight(f.height)
                  setMasks([])
                  setCrop(50)
                }
              }}
            >
              {f.ratio}
            </button>
          ))}
          <span>1080 × {height} px</span>
          <a href={'/api/assets/' + encodeURIComponent(artwork)} target="_blank" rel="noreferrer">
            {t('시안 원본 열기', 'Open draft')}
          </a>
        </div>
        <div className="ad-frame">
          <canvas
            ref={canvas}
            width={1080}
            height={height}
            hidden={!ready}
            aria-label={t('합성 미리보기', 'Export preview')}
            data-editable={editable}
            onPointerDown={(e) => {
              if (!editable || !e.isPrimary || e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              setDrag({ ...point(e), width: 0, height: 0 })
            }}
            onPointerMove={(e) => {
              if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
              const { x, y } = point(e)
              setDrag({ ...drag, width: x - drag.x, height: y - drag.y })
            }}
            onPointerUp={(e) => {
              if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
              const area = rectangle(drag, e)
              if (area.width && area.height) setMasks([...masks, area])
              setDrag(undefined)
            }}
            onLostPointerCapture={() => setDrag(undefined)}
          />
          {!ready && (
            <span role="status">
              {failed
                ? t('원본 이미지를 열 수 없습니다.', 'Could not open the original image.')
                : t('원본을 불러오는 중', 'Loading original')}
            </span>
          )}
        </div>
        {slider(t('잘라낼 위치', 'Crop position'), crop, (v) => {
          setCrop(v)
          setMasks([])
        })}
        <button className="solid" disabled={!ready || !!drag} onClick={download}>
          <Download />
          {t('PNG 다운로드', 'Download PNG')}
        </button>
      </section>
      <section className="ad-controls">
        {children}
        <label className="ad-layer">
          <input
            type="checkbox"
            disabled={!product}
            checked={overlay}
            onChange={(e) => setOverlay(e.target.checked)}
          />
          {t('제품 원본 합성', 'Overlay product photo')}
        </label>
        {overlay ? (
          <>
            {slider(
              t('제품 크기', 'Product size'),
              placement.size,
              (size) => setPlacement({ ...placement, size }),
              1,
            )}
            {slider(t('가로 위치', 'Horizontal position'), placement.x, (x) =>
              setPlacement({ ...placement, x }),
            )}
            {slider(t('세로 위치', 'Vertical position'), placement.y, (y) =>
              setPlacement({ ...placement, y }),
            )}
            <small>
              {t(
                '미리보기에서 손가락처럼 제품을 가릴 부분을 사각형으로 드래그하세요. 비율과 자르기 위치를 바꾸면 가림이 초기화됩니다.',
                'Drag rectangles on the preview to reveal fingers or other areas of the draft. Changing crop or format clears masks.',
              )}
            </small>
            <div className="row">
              <button disabled={!masks.length} onClick={() => setMasks(masks.slice(0, -1))}>
                <Undo2 />
                {t('가림 취소', 'Undo mask')}
              </button>
              <button
                onClick={() => {
                  setPlacement(center)
                  setMasks([])
                }}
              >
                <RotateCcw />
                {t('합성 초기화', 'Reset overlay')}
              </button>
            </div>
          </>
        ) : (
          <small>
            {t(
              '배경이 투명한 제품 PNG를 선택하면 원본 라벨을 그대로 얹을 수 있습니다.',
              'Choose a transparent product PNG to keep the original label.',
            )}
          </small>
        )}
      </section>
    </div>
  )
}
