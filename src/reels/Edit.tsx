import { useState } from 'react'
import { ArrowDown, ArrowUp, Captions, Music2, Plus, Trash2 } from 'lucide-react'
import { t } from '../../shared/i18n'
import { maxCaption, maxEditMs, maxShots, type ReelEdit, type ReelMedia, type Shot } from '../../shared/reels'
import { fileUrl } from './api'
import { firstShot, lengthMs, nextCaption, removeShot, totalMs } from './draft'
import { clock, TimeInput, UploadButton } from './Preview'

export function Edit({
  media,
  edit,
  current,
  select,
  change,
  upload,
}: {
  media: ReelMedia[]
  edit: ReelEdit
  current: number
  select: (index: number) => void
  change: (next: ReelEdit) => void
  upload: (file: File) => void
}) {
  const [addId, setAddId] = useState('')
  const { shots, captions } = edit
  const byId = (id?: string) => media.find((m) => m.id === id)
  const video = media.filter((m) => m.kind !== 'music')
  const add = byId(addId) ?? video[0]
  const total = totalMs(shots)
  const draft = nextCaption(captions, total)
  const shot = shots[current]
  const active = byId(shot?.mediaId)
  const music = byId(edit.musicId)
  function updateShot(clip: Shot) {
    change({ ...edit, shots: shots.with(current, clip) })
  }
  function reorder(from: number, to: number) {
    const sorted = [...shots]
    sorted.splice(to, 0, ...sorted.splice(from, 1))
    change({ ...edit, shots: sorted })
    select(to)
  }
  return (
    <>
      <section>
        <div className="reel-row">
          <h3>
            {t('클립 순서', 'Clip order')}{' '}
            <small>
              {shots.length} / {maxShots}
            </small>
          </h3>
          <strong>{clock(total)} / 1:30</strong>
        </div>
        <div className="reel-list">
          {shots.map((clip, i) => (
            <div key={i} className="reel-row reel-clip" data-active={current === i}>
              <button aria-pressed={i === current} onClick={() => select(i)}>
                <small>{String(i + 1).padStart(2, '0')}</small>
                <span>{byId(clip.mediaId)?.name}</span>
                <small>{clock(lengthMs(clip))}</small>
              </button>
              <button
                className="icon"
                disabled={i === 0}
                onClick={() => reorder(i, i - 1)}
                aria-label={t('클립 위로 ', 'Move clip up ') + (i + 1)}
              >
                <ArrowUp />
              </button>
              <button
                className="icon"
                disabled={i === shots.length - 1}
                onClick={() => reorder(i, i + 1)}
                aria-label={t('클립 아래로 ', 'Move clip down ') + (i + 1)}
              >
                <ArrowDown />
              </button>
              <button
                className="icon"
                aria-label={t('클립 삭제 ', 'Remove clip ') + (i + 1)}
                onClick={() => {
                  const next = removeShot(shots, current, i)
                  change({ ...edit, shots: next.shots })
                  select(next.current)
                }}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </div>
        {active && (
          <div className="reel-row reel-cuts">
            <TimeInput
              label={t('클립 시작 (초)', 'Clip start (s)')}
              value={shot.startMs}
              max={active.durationMs}
              change={(startMs) => updateShot({ ...shot, startMs })}
            />
            <TimeInput
              label={t('클립 종료 (초)', 'Clip end (s)')}
              value={shot.endMs}
              max={active.durationMs}
              change={(endMs) => updateShot({ ...shot, endMs })}
            />
            <small>
              {t('원본 ', 'Source ')}
              {clock(active.durationMs)}
            </small>
          </div>
        )}
        {add && (
          <div className="reel-row">
            <select
              aria-label={t('추가할 영상', 'Video to add')}
              value={add.id}
              onChange={(e) => setAddId(e.target.value)}
            >
              {video.map((file) => (
                <option key={file.id} value={file.id}>
                  {file.name} · {clock(file.durationMs)}
                </option>
              ))}
            </select>
            <button
              className="reel-soft"
              disabled={shots.length >= maxShots || !(total <= maxEditMs - 500)}
              onClick={() => {
                change({ ...edit, shots: [...shots, firstShot(add, maxEditMs - total)] })
                select(shots.length)
              }}
            >
              <Plus />
              {t('클립 추가', 'Add clip')}
            </button>
          </div>
        )}
        <label className="reel-row">
          {t('세로 화면', 'Vertical fit')}
          <select
            value={edit.fit}
            onChange={(e) => change({ ...edit, fit: e.target.value === 'cover' ? 'cover' : 'contain' })}
          >
            <option value="contain">{t('전체 표시 · 검은 여백', 'Fit entire image · black bars')}</option>
            <option value="cover">{t('가득 채우기 · 중앙 자르기', 'Fill frame · center crop')}</option>
          </select>
        </label>
      </section>
      <section>
        <div className="reel-row">
          <h3>
            <Music2 />
            {t('오디오', 'Audio')}
          </h3>
          <UploadButton kind="music" upload={upload} />
        </div>
        <label className="reel-check">
          <input
            type="checkbox"
            checked={edit.keepAudio}
            onChange={(e) => change({ ...edit, keepAudio: e.target.checked })}
          />
          {t('클립 원본 소리 유지', 'Keep original audio')}
        </label>
        <select
          aria-label={t('배경 음악', 'Background music')}
          value={edit.musicId ?? ''}
          onChange={(e) => change({ ...edit, musicId: e.target.value || undefined })}
        >
          <option value="">{t('배경 음악 없음', 'No background music')}</option>
          {media
            .filter((m) => m.kind === 'music')
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
        {music && (
          <>
            <audio controls preload="metadata" src={fileUrl(music)} aria-label={music.name} />
            <label className="reel-row">
              {t('음악 음량', 'Music volume')}
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(edit.musicVolume * 100)}
                onChange={(e) => change({ ...edit, musicVolume: e.target.valueAsNumber / 100 })}
              />
              <span>{Math.round(edit.musicVolume * 100)}%</span>
            </label>
            <p>{t('영상보다 짧은 음악은 반복합니다.', 'Shorter tracks repeat to the end of the video.')}</p>
          </>
        )}
      </section>
      <section>
        <div className="reel-row">
          <h3>
            <Captions />
            {t('자막', 'Captions')} <small>{captions.length} / 8</small>
          </h3>
          <button
            className="reel-soft"
            disabled={!draft}
            onClick={() => draft && change({ ...edit, captions: [...captions, draft] })}
          >
            <Plus />
            {t('자막 추가', 'Add caption')}
          </button>
        </div>
        <p>
          {t(
            '완성 영상의 시작점을 기준으로 시간을 지정하세요.',
            'Set times relative to the start of the finished video.',
          )}
        </p>
        {captions.map((caption, i) => {
          const title = t('자막 ', 'Caption ') + (i + 1)
          function patch(fields: Partial<typeof caption>) {
            change({ ...edit, captions: captions.with(i, { ...caption, ...fields }) })
          }
          return (
            <div key={i} className="reel-caption">
              <div className="reel-row">
                <textarea
                  aria-label={title}
                  maxLength={maxCaption}
                  rows={2}
                  value={caption.text}
                  placeholder={title}
                  onChange={(e) => patch({ text: e.target.value })}
                />
                <button
                  className="icon"
                  aria-label={title + t(' 삭제', ' remove')}
                  onClick={() => change({ ...edit, captions: captions.filter((_, j) => i !== j) })}
                >
                  <Trash2 />
                </button>
              </div>
              <div className="reel-row">
                <TimeInput
                  label={title + t(' 시작 (초)', ' start (s)')}
                  value={caption.startMs}
                  max={total}
                  change={(startMs) => patch({ startMs })}
                />
                <TimeInput
                  label={title + t(' 종료 (초)', ' end (s)')}
                  value={caption.endMs}
                  max={total}
                  change={(endMs) => patch({ endMs })}
                />
                <select
                  aria-label={title + t(' 위치', ' position')}
                  value={caption.position}
                  onChange={(e) => patch({ position: e.target.value as typeof caption.position })}
                >
                  <option value="bottom">{t('하단', 'Bottom')}</option>
                  <option value="center">{t('중앙', 'Center')}</option>
                  <option value="top">{t('상단', 'Top')}</option>
                </select>
              </div>
            </div>
          )
        })}
      </section>
    </>
  )
}
