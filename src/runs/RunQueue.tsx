import { t } from '../../shared/i18n'
import { serverMessage } from '../serverMessage'
import { pending, type useQueue } from './useQueue'
import type { StepState } from '../../shared/runtime'
import { Dialog } from '../app/Dialogs'
import './queue.css'

type Props = { queue: ReturnType<typeof useQueue>; close: () => void; studio: () => void }
export function RunQueue({ queue, close, studio }: Props) {
  const labels: Record<StepState, string> = {
    success: t('완료', 'Completed'),
    running: t('실행 중', 'Running'),
    waiting: t('대기', 'Queued'),
    stopped: t('중단', 'Stopped'),
    uncertain: t('전송 확인 필요', 'Check delivery'),
    choosing: t('선택 대기', 'Choose an image'),
    failed: t('실패', 'Failed'),
  }
  return (
    <Dialog title={t('실행 대기열', 'Run queue')} close={close}>
      {queue.offline && <p role="status">{t('서버에 다시 연결 중입니다.', 'Reconnecting to the server…')}</p>}
      {queue.runs.some((r) => r.state === 'uncertain') && (
        <p role="alert">
          {t(
            'GPT 전송을 일시 정지했습니다. 사용량과 결과를 확인한 뒤 재시도하거나 실행을 중단하세요.',
            'GPT dispatch paused. Check usage and results before retrying or stopping the run.',
          )}
        </p>
      )}
      {!queue.offline && !queue.runs.length && <p>{t('아직 실행한 작업이 없습니다.', 'No runs yet.')}</p>}
      {queue.runs.map((run) => (
        <article className="run-record" key={run.id}>
          <div>
            <strong>{run.name}</strong>
            <time>{new Date(run.created).toLocaleString()}</time>
          </div>
          <div>
            <span>
              {labels[run.state]} · {run.steps.filter((s) => s.state === 'success').length}/{run.steps.length}
            </span>
            {pending(run) && (
              <button onClick={() => queue.action(run.id, 'cancel')}>{t('실행 중단', 'Stop')}</button>
            )}
          </div>
          {run.detached && (
            <button onClick={studio}>
              {t('이전 입력의 결과 보기', 'View earlier results')} · Result Studio
            </button>
          )}
          {run.steps
            .filter((step) => step.resultText || !['success', 'stopped', 'waiting'].includes(step.state))
            .map((step) => (
              <section key={step.id}>
                <strong>{step.title}</strong> · {labels[step.state]}
                {step.resultText && <p>{step.resultText}</p>}
                {step.attempt && (
                  <details>
                    <summary>{t('이전 요청 보기', 'View previous request')}</summary>
                    <p>
                      {[
                        step.attempt.model,
                        step.attempt.effort,
                        step.attempt.optimizeReferences ? 'WebP 1,536 px' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p>{step.attempt.prompt}</p>
                    {step.attempt.images.map((id, i) => (
                      <img
                        key={id}
                        src={'/api/assets/' + encodeURIComponent(id) + '/thumb?size=small'}
                        loading="lazy"
                        alt={t('참조 ', 'Reference ') + (i + 1)}
                      />
                    ))}
                  </details>
                )}
                {step.error && <p>{serverMessage(step.error.replace(/^「.*?」 /, ''))}</p>}
                {step.state === 'choosing' &&
                  step.candidates?.map((asset, i) => (
                    <button
                      key={asset}
                      onClick={() => queue.action(run.id, 'choose', { node: step.id, asset })}
                    >
                      <img
                        src={'/api/assets/' + encodeURIComponent(asset) + '/thumb?size=small'}
                        loading="lazy"
                        alt={t('후보 ', 'Candidate ') + (i + 1)}
                      />
                    </button>
                  ))}
                {step.retryToken && run.state !== 'stopped' && (
                  <button
                    className="solid"
                    onClick={() => {
                      if (
                        window.confirm(
                          t(
                            '승인했던 입력으로 다시 실행할까요? 이미 전송했다면 구독 사용량이 추가로 차감될 수 있습니다.',
                            'Run again with the approved inputs? A previous request may already count toward your allowance.',
                          ),
                        )
                      )
                        void queue.action(run.id, 'retry', {
                          node: step.id,
                          retryToken: step.retryToken,
                          confirmed: true,
                        })
                    }}
                  >
                    {t('확인 후 재시도', 'Review and retry')}
                  </button>
                )}
              </section>
            ))}
        </article>
      ))}
    </Dialog>
  )
}
