import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  Columns2,
  GalleryHorizontalEnd,
  Grid2X2,
  Maximize,
  Minimize,
  Minus,
  Plus,
  RotateCcw,
  SquareSplitHorizontal,
} from 'lucide-react'
import type { Asset } from '../../../shared/model'
import { t } from '../../../shared/i18n'
import { inputs } from '../../../shared/graph/engine'
import { useBlocks, useImageChoice, type BodyProps } from './context'

const home = { zoom: 1, x: 0, y: 0 }

export function Compare({ id, data }: BodyProps) {
  const { assets, graph, phase, resume } = useBlocks()
  const { selected, pick } = useImageChoice(id, data)
  const images = inputs(graph, id)
    .images.map((key) => assets[key])
    .filter(Boolean)
  return (
    <ImageComparison
      images={images}
      selected={selected}
      pick={pick}
      resume={phase[id] === 'choosing' ? (asset) => resume(id, asset) : undefined}
    />
  )
}

type ComparisonProps = {
  images: Asset[]
  selected?: string
  pick: (id: string) => void
  resume?: (id: string) => void
  dismiss?: () => void
}

export function ImageComparison({ images, selected, pick, resume, dismiss }: ComparisonProps) {
  const modes = [
    { id: 'side', icon: Columns2, label: t('나란히', 'Side by side') },
    { id: 'slide', icon: SquareSplitHorizontal, label: t('슬라이더', 'Slider') },
    { id: 'grid', icon: Grid2X2, label: t('격자', 'Grid') },
  ] as const

  const [mode, setMode] = useState<(typeof modes)[number]['id']>('side')
  const [full, setFull] = useState(!!dismiss)
  const toggle = () => (dismiss ? dismiss() : setFull(!full))
  const [position, setPosition] = useState(home)
  const [split, setSplit] = useState(50)
  const drag = useRef<{ x: number; y: number; start: typeof home } | null>(null)
  const chosen = images.find((a) => a.id === selected) ?? images[0]
  const [peer, setPeer] = useState<string>()
  const pair = [
    chosen,
    images.find((a) => a.id === peer && a.id !== chosen?.id) ?? images.find((a) => a.id !== chosen?.id),
  ].filter((image) => image !== undefined)
  const shown = mode === 'grid' ? images : pair

  function zoom(factor: number) {
    setPosition((pos) => {
      const value = Math.min(10, pos.zoom * factor)
      return value <= 1 ? home : { ...pos, zoom: value }
    })
  }

  function select(image: Asset) {
    if (chosen && image.id !== chosen.id) setPeer(chosen.id)
    pick(image.id)
  }

  function frame(image: Asset) {
    return (
      <img
        src={full ? image.url : image.thumb}
        loading={mode === 'grid' ? 'lazy' : 'eager'}
        alt={image.name}
        draggable={false}
        style={{
          transform: 'translate(' + position.x + '%, ' + position.y + '%) scale(' + position.zoom + ')',
        }}
      />
    )
  }

  if (!chosen)
    return (
      <div className="nl-drop">
        <GalleryHorizontalEnd size={24} />
        {t('비교할 이미지를 연결하세요.', 'Connect images to compare.')}
      </div>
    )

  const fullScreenLabel = full ? t('전체 화면 닫기', 'Exit full screen') : t('전체 화면', 'Full screen')
  const panel = (
    <div className="nl-compare nodrag nopan nowheel">
      <div className="nl-compare-tools">
        {modes.map(({ id, icon: Icon, label }) => (
          <button
            key={id}
            title={label}
            aria-label={label}
            aria-pressed={id === mode}
            onClick={() => setMode(id)}
          >
            <Icon size={16} />
          </button>
        ))}
        <span />
        <button title={t('축소', 'Zoom out')} aria-label={t('축소', 'Zoom out')} onClick={() => zoom(0.8)}>
          <Minus size={15} />
        </button>
        <output>{Math.round(position.zoom * 100)}%</output>
        <button title={t('확대', 'Zoom in')} aria-label={t('확대', 'Zoom in')} onClick={() => zoom(1.25)}>
          <Plus size={15} />
        </button>
        <button
          title={t('보기 초기화', 'Reset view')}
          aria-label={t('보기 초기화', 'Reset view')}
          onClick={() => setPosition(home)}
        >
          <RotateCcw size={15} />
        </button>
        <button title={fullScreenLabel} aria-label={fullScreenLabel} onClick={toggle}>
          {full ? <Minimize size={16} /> : <Maximize size={16} />}
        </button>
      </div>
      <div
        className={'nl-views nl-' + mode}
        style={{
          gridTemplateColumns:
            'repeat(' + (mode === 'slide' || shown.length === 1 ? 1 : 2) + ', minmax(0, 1fr))',
        }}
        onWheel={(e) => {
          if (mode === 'grid' && images.length > 4 && !e.ctrlKey && !e.metaKey) return
          e.stopPropagation()
          zoom(e.deltaY > 0 ? 0.9 : 1.1)
        }}
      >
        {shown.map((image, i) => {
          if (mode === 'slide' && i) return null
          return (
            <div
              key={image.id}
              className="nl-view"
              onDoubleClick={toggle}
              style={{ cursor: position.zoom > 1 ? 'grab' : 'zoom-in' }}
              onPointerDown={(e) => {
                if (e.button || position.zoom <= 1) return
                drag.current = { x: e.clientX, y: e.clientY, start: position }
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onLostPointerCapture={() => {
                drag.current = null
              }}
              onPointerMove={(e) => {
                if (!drag.current) return
                const { x, y, start } = drag.current
                const rect = e.currentTarget.getBoundingClientRect()
                const limit = (start.zoom - 1) * 50
                const clamp = (v: number) => Math.min(limit, Math.max(-limit, v))
                setPosition({
                  zoom: start.zoom,
                  x: clamp(start.x + (100 * (e.clientX - x)) / rect.width),
                  y: clamp(start.y + (100 * (e.clientY - y)) / rect.height),
                })
              }}
            >
              {frame(image)}
              {mode === 'slide' && pair[1] && (
                <>
                  <div className="nl-reveal" style={{ clipPath: 'inset(0 0 0 ' + split + '%)' }}>
                    {frame(pair[1])}
                  </div>
                  <div className="nl-split" style={{ left: split + '%' }} />
                  <input
                    type="range"
                    aria-label={t('이미지 경계', 'Image divider')}
                    value={split}
                    onChange={(e) => setSplit(e.target.valueAsNumber)}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                  />
                </>
              )}
              {(mode === 'slide' ? shown : [image]).map((asset) => (
                <button
                  className="nl-pick"
                  key={asset.id}
                  aria-pressed={asset.id === selected}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => select(asset)}
                  title={t(asset.name + ' 선택', 'Select ' + asset.name)}
                  aria-label={t(asset.name + ' 선택', 'Select ' + asset.name)}
                >
                  {asset.id === selected && <Check size={13} />} {asset.width} × {asset.height}
                </button>
              ))}
            </div>
          )
        })}
      </div>
      <div className="nl-compare-details">
        {images.length > 2 && mode !== 'grid' && (
          <select
            aria-label={t('비교할 이미지', 'Image to compare')}
            value={pair[1]?.id}
            onChange={(e) => setPeer(e.target.value)}
          >
            {images
              .filter((a) => a.id !== chosen.id)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        )}
        <span title={chosen.prompt}>
          {images.length < 2
            ? t('이미지를 한 장 더 연결하세요.', 'Connect one more image.')
            : [chosen.name, chosen.model, chosen.settings?.ratio, chosen.settings?.quality]
                .filter(Boolean)
                .join(' · ')}
        </span>
      </div>
      {resume && (
        <button
          className="nl-action"
          onClick={() => {
            setFull(false)
            resume(chosen.id)
          }}
        >
          {t('선택한 이미지로 계속', 'Continue with selected image')}
        </button>
      )}
      {full && chosen.prompt && <div className="nl-caption">{chosen.prompt}</div>}
    </div>
  )
  return full ? (
    <>
      {!dismiss && <div className="nl-drop">{t('전체 화면에서 비교 중', 'Comparing in full screen')}</div>}
      {createPortal(
        <dialog
          ref={(dialog) => {
            if (dialog && !dialog.open) dialog.showModal()
          }}
          aria-label={t('전체 화면 비교', 'Full-screen comparison')}
          className="nl-full"
          onCancel={(e) => {
            e.stopPropagation()
            toggle()
          }}
          onKeyDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {panel}
        </dialog>,
        document.body,
      )}
    </>
  ) : (
    panel
  )
}
