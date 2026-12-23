import { RefreshCw } from 'lucide-react'
import { t } from '../../shared/i18n'
import type { ReelMedia, ReelRun } from '../../shared/reels'
import { serverMessage } from '../serverMessage'
import { FalStorageNotice, modeLabel, PlanDetails } from './Generate'

export function Runs({
  runs,
  active,
  reference,
  select,
  reload,
  compare,
  toggle,
}: {
  runs: ReelRun[]
  active?: ReelRun
  reference?: ReelMedia
  select: (id: string) => void
  reload: () => void
  compare: boolean
  toggle: () => void
}) {
  const status = {
    submitting: t('제출 중', 'Submitting'),
    pending: t('처리 중', 'Processing'),
    done: t('완료', 'Ready'),
    failed: t('실패', 'Failed'),
    uncertain: t('접수 확인 필요', 'Check submission'),
  }
  return (
    <>
      <section>
        <div className="reel-row">
          <h3>{t('생성 기록', 'Generation history')}</h3>
          <button onClick={reload} className="icon" aria-label={t('기록 새로고침', 'Refresh history')}>
            <RefreshCw />
          </button>
        </div>
        <div className="reel-list reel-jobs">
          {runs.map((job) => (
            <button
              key={job.id}
              className="reel-item"
              aria-pressed={job.id === active?.id}
              onClick={() => select(job.id)}
            >
              <span>
                <strong>
                  {modeLabel(job.draft.mode)} · {job.draft.engine === 'fal' ? 'Kling' : 'ComfyUI'}
                </strong>
                <small>{new Date(job.created).toLocaleString()}</small>
              </span>
              <span data-state={job.state}>{status[job.state]}</span>
            </button>
          ))}
        </div>
        {!active && (
          <p>
            {t(
              '승인한 영상 생성 요청과 결과가 여기에 저장됩니다.',
              'Approved requests and generated videos appear here.',
            )}
          </p>
        )}
        {active?.result && (
          <button className="reel-soft" onClick={toggle} aria-pressed={compare}>
            {compare ? t('결과만 보기', 'Show result only') : t('참고 영상과 비교', 'Compare to reference')}
          </button>
        )}
        {active?.error && <p role="alert">{serverMessage(active.error)}</p>}
        {active?.state === 'pending' &&
          (active.draft.engine === 'fal' ? (
            <FalStorageNotice />
          ) : (
            <p>
              {t(
                '상태 확인을 누르면 생성이 끝난 영상을 이 기기에 저장합니다.',
                'Check status to save the video here when it is ready.',
              )}
            </p>
          ))}
        {active?.requestId && (
          <p>
            {t('접수 번호 ', 'Request ID ')}
            {active.requestId}
          </p>
        )}
      </section>
      {active && <PlanDetails plan={active} source={reference} />}
    </>
  )
}
