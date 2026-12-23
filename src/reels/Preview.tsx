import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, Film, Pause, Play, Scissors, Upload } from 'lucide-react'
import { t } from '../../shared/i18n'
import type { ReelMedia, ReelRange } from '../../shared/reels'
import { fileUrl } from './api'
import { lengthMs } from './draft'

export function clock(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return '–'
  const minutes = Math.floor(ms / 60000)
  const seconds = ((ms % 60000) / 1000)
    .toFixed(3)
    .padStart(6, '0')
    .replace(/\.?0+$/, '')
  return minutes + ':' + seconds
}

export function TimeInput({
  label,
  value,
  change,
  max,
  whole = false,
}: {
  label: string
  value: number
  change: (n: number) => void
  max: number
  whole?: boolean
}) {
  return (
    <label className="reel-time">
      {label}
      <input
        type="number"
        inputMode="decimal"
        min={whole ? 3 : 0}
        max={Number.isFinite(max) ? max / 1000 : undefined}
        step={whole ? 1 : 0.001}
        value={Number.isFinite(value) ? value / 1000 : ''}
        onChange={(e) => change(Math.round(e.currentTarget.valueAsNumber * 1000))}
      />
    </label>
  )
}

export function UploadButton({ kind, upload }: { kind: 'video' | 'music'; upload: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const music = kind === 'music'
  return (
    <>
      <input
        ref={input}
        hidden
        type="file"
        aria-label={music ? t('음악 파일', 'Music file') : t('참고 영상 파일', 'Reference video file')}
        accept={music ? '.mp3,.wav,.aac,.m4a' : '.mp4,.mov,video/mp4,video/quicktime'}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) upload(file)
        }}
      />
      <button className="reel-soft" onClick={() => input.current?.click()}>
        <Upload />
        {music ? t('음악 업로드', 'Upload music') : t('영상 업로드', 'Upload video')}
      </button>
    </>
  )
}

export function Download({ media }: { media: ReelMedia }) {
  return (
    <a className="reel-download" href={fileUrl(media) + '/download'} download>
      <ArrowDownToLine size={16} />
      {t('MP4 다운로드', 'Download MP4')}
    </a>
  )
}

export function Preview({
  media,
  range,
  changeStart,
  other,
  children,
}: {
  media?: ReelMedia
  range?: ReelRange
  changeStart?: (ms: number) => void
  other?: ReelMedia
  children?: ReactNode
}) {
  const video = useRef<HTMLVideoElement>(null)
  const comparison = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)
  const start = range?.startMs ?? 0
  const end = range?.endMs ?? 0
  const selected = media && range && start >= 0 && end > start && end <= media.durationMs

  useEffect(() => {
    const el = video.current
    if (!el) return
    el.pause()
    comparison.current?.pause()
    el.currentTime = selected ? start / 1000 : 0
    setPlaying(false)
  }, [media?.id, other?.id, start, end, selected])

  return (
    <section className="reel-preview" aria-label={t('미리보기', 'Preview')}>
      <div className="reel-stage">
        {children ??
          (media ? (
            <div className="reel-comparison">
              <video
                key={media.id}
                controls
                playsInline
                preload="metadata"
                src={fileUrl(media)}
                ref={video}
                aria-label={media.name}
                onLoadedMetadata={() => setError(false)}
                onError={() => setError(true)}
                onPause={() => {
                  if (playing) comparison.current?.pause()
                  setPlaying(false)
                }}
                onTimeUpdate={(event) => {
                  if (playing && event.currentTarget.currentTime >= end / 1000) event.currentTarget.pause()
                }}
              />
              {other && (
                <video
                  key={other.id}
                  ref={comparison}
                  controls
                  playsInline
                  preload="metadata"
                  src={fileUrl(other)}
                  aria-label={other.name}
                />
              )}
            </div>
          ) : (
            <div className="reel-placeholder">
              <Film size={36} />
              <strong>9 : 16</strong>
              <span>1080 × 1920</span>
            </div>
          ))}
      </div>
      {media && (
        <>
          <div className="reel-clip-title">
            <strong title={media.name}>
              {other ? t('참고 영상 · 생성 결과', 'Reference · Generated') : media.name}
            </strong>
            <span>
              {media.width} × {media.height} · {clock(media.durationMs)}
            </span>
          </div>
          {error && <p role="alert">{t('이 영상을 재생할 수 없습니다.', 'Unable to play this video.')}</p>}
          {range && (
            <>
              <div className="reel-track">
                {selected && (
                  <span
                    style={{
                      marginLeft: (start / media.durationMs) * 100 + '%',
                      width: (lengthMs(range) / media.durationMs) * 100 + '%',
                    }}
                  />
                )}
              </div>
              <div className="reel-row">
                <button
                  className="reel-soft"
                  disabled={!selected}
                  onClick={() => {
                    const el = video.current
                    if (!el) return
                    if (playing) return el.pause()
                    el.currentTime = start / 1000
                    const pair = comparison.current
                    if (pair) pair.currentTime = 0
                    setPlaying(true)
                    void Promise.all([el.play(), pair?.play()]).catch(() => {
                      el.pause()
                      pair?.pause()
                      setPlaying(false)
                    })
                  }}
                >
                  {playing ? <Pause /> : <Play />}
                  {playing
                    ? t('일시정지', 'Pause')
                    : other
                      ? t('함께 재생', 'Play both')
                      : t('선택 구간 재생', 'Play selection')}
                </button>
                {changeStart && (
                  <button
                    onClick={() => {
                      if (video.current) changeStart(Math.round(video.current.currentTime * 1000))
                    }}
                  >
                    <Scissors />
                    {t('여기서 시작', 'Set start here')}
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
