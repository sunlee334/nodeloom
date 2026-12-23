import { useState } from 'react'
import { Check, ExternalLink, FileVideo, Link2, RefreshCw } from 'lucide-react'
import { t } from '../../shared/i18n'
import type { ReelMedia } from '../../shared/reels'
import type { ReelSource } from './sources'
import { clock, UploadButton } from './Preview'

export type SocialLink = Extract<ReelSource, { kind: 'social' }>

export function Reference({
  sources,
  selected,
  link,
  load,
  upload,
  choose,
  reload,
}: {
  sources: ReelMedia[]
  selected?: ReelMedia
  link?: SocialLink
  load: (raw: string) => void
  upload: (file: File) => void
  choose: (file: ReelMedia) => void
  reload: () => void
}) {
  const [url, setUrl] = useState(link?.url ?? '')
  const [drag, setDrag] = useState(false)
  const kinds = {
    export: t('완성본', 'Export'),
    generated: t('생성 결과', 'Generated'),
    video: t('원본', 'Original'),
    music: t('음악', 'Music'),
  }
  return (
    <>
      <section>
        <h3>{t('참고 영상 가져오기', 'Import reference video')}</h3>
        <form
          className="reel-row"
          onSubmit={(e) => {
            e.preventDefault()
            load(url.trim())
          }}
        >
          <input
            type="url"
            value={url}
            required
            maxLength={8192}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t('릴스, 쇼츠, 틱톡 또는 영상 주소', 'Reels, Shorts, TikTok or video URL')}
            aria-label={t('참고 영상 URL', 'Reference video URL')}
            data-initial-focus
          />
          <button className="reel-soft" disabled={!url.trim()}>
            <Link2 />
            {t('링크 불러오기', 'Load link')}
          </button>
        </form>
        {link ? (
          <div className="reel-message" role="status">
            <a href={link.url} target="_blank" rel="noreferrer">
              {link.platform} {t('원본 열기', 'Open post')} <ExternalLink size={13} />
            </a>
            <p>
              {t(
                '공유 링크는 미리보기용입니다. 생성과 편집에는 사용 권한이 있는 영상 파일을 올리세요.',
                'Shared links are for preview. Upload a video you have permission to use to generate or edit.',
              )}
            </p>
          </div>
        ) : (
          <p>
            {t(
              '공유 링크는 미리 볼 수 있어요. 직접 연결된 영상은 이 기기에 저장합니다.',
              'Preview a shared post or import a directly linked video to this device.',
            )}
          </p>
        )}
        <div
          className="reel-drop"
          data-drag={drag}
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
          }}
        >
          <UploadButton kind="video" upload={upload} />
          <span>{t('또는 파일을 여기로 드래그하세요.', 'Or drop a file here.')}</span>
          <small>MP4 · MOV · {t('최대 3분, 200MB', 'Up to 3 min, 200 MB')}</small>
        </div>
      </section>
      <section>
        <div className="reel-row">
          <h3>
            {t('내 영상', 'My videos')} <small>{sources.length}</small>
          </h3>
          <button
            className="icon"
            aria-label={t('영상 목록 새로고침', 'Refresh video list')}
            onClick={reload}
          >
            <RefreshCw />
          </button>
        </div>
        {sources.length ? (
          <div className="reel-list">
            {sources.map((file) => (
              <button
                key={file.id}
                className="reel-item"
                aria-pressed={file.id === selected?.id}
                onClick={() => choose(file)}
              >
                <FileVideo />
                <span>
                  <strong>{file.name}</strong>
                  <small>
                    {kinds[file.kind]} · {file.width} × {file.height} ·{' '}
                    {new Date(file.created).toLocaleString()}
                  </small>
                </span>
                {file.id === selected?.id && <Check />}
                {clock(file.durationMs)}
              </button>
            ))}
          </div>
        ) : (
          <p>
            {t(
              '불러온 영상, 생성 결과와 완성본이 여기에 저장됩니다.',
              'Uploaded videos, generated clips and finished exports appear here.',
            )}
          </p>
        )}
      </section>
    </>
  )
}
