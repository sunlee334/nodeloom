import { useLayoutEffect, useRef, useState } from 'react'
import { Download, Images, Maximize, X } from 'lucide-react'
import { t } from '../../shared/i18n'
import type { Asset } from '../../shared/model'
import { download } from '../api'
import { showModal } from './Dialogs'
import './viewer.css'

type Props = {
  asset: Asset
  close: () => void
  studio?: () => void
}

type Scale = 'fit' | 1 | 2

export function ImageViewer({ asset, close, studio }: Props) {
  const [scale, setScale] = useState<Scale>('fit')
  const stage = useRef<HTMLDivElement>(null)
  const fit = scale === 'fit'
  const fitLabel = t('화면 맞춤', 'Fit to view')

  useLayoutEffect(() => {
    const view = stage.current!
    view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2
    view.scrollTop = (view.scrollHeight - view.clientHeight) / 2
  }, [scale])

  return (
    <dialog
      ref={showModal}
      className="lightbox"
      aria-label={t('원본 보기', 'View original')}
      onCancel={(event) => {
        event.stopPropagation()
        close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return
        if (e.key === '0') setScale('fit')
        if (e.key === '1') setScale(1)
        if (e.key === '2') setScale(2)
      }}
    >
      <header>
        <div className="viewer-info">
          <strong title={asset.name}>{asset.name}</strong>
          <span>
            {asset.width} × {asset.height}
          </span>
        </div>
        <div className="viewer-tools">
          {studio && (
            <button onClick={studio} aria-label="Result Studio">
              <Images />
              <span>Result Studio</span>
            </button>
          )}
          <button
            aria-label={t('다운로드', 'Download')}
            title={t('다운로드', 'Download')}
            onClick={() => download(asset.id)}
          >
            <Download />
          </button>
          <button aria-label={t('닫기', 'Close')} title={t('닫기', 'Close') + ' (Esc)'} onClick={close}>
            <X />
          </button>
        </div>
      </header>
      <div
        className="viewer-stage"
        ref={stage}
        tabIndex={0}
        onClick={(e) => {
          if (e.target === e.currentTarget) close()
        }}
      >
        <img
          alt={asset.name}
          src={asset.url}
          width={fit ? asset.width : asset.width * scale}
          height={fit ? asset.height : asset.height * scale}
          className={fit ? 'fit' : undefined}
          draggable={false}
          onPointerDown={(e) => {
            if (!fit && e.button === 0 && e.pointerType === 'mouse')
              e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!fit && e.pointerType === 'mouse' && e.currentTarget.hasPointerCapture(e.pointerId))
              stage.current?.scrollBy(-e.movementX, -e.movementY)
          }}
          onDoubleClick={() => setScale(fit ? 2 : 'fit')}
        />
      </div>
      <footer>
        <div className="viewer-zoom" role="group" aria-label={t('이미지 배율', 'Image zoom')}>
          <button
            data-initial-focus
            title={fitLabel + ' (0)'}
            aria-pressed={fit}
            onClick={() => setScale('fit')}
          >
            <Maximize />
            {fitLabel}
          </button>
          {([1, 2] as const).map((value) => (
            <button
              key={value}
              title={value + '00% (' + value + ')'}
              aria-pressed={scale === value}
              onClick={() => setScale(value)}
            >
              {value}00%
            </button>
          ))}
        </div>
      </footer>
    </dialog>
  )
}
