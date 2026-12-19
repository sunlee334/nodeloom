import { useState } from 'react'
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CirclePause,
  CircleStop,
  Clock3,
  Images,
  ListChecks,
  MousePointerClick,
  RotateCcw,
  Square,
  WifiOff,
  type LucideIcon,
} from 'lucide-react'
import { language, t } from '../../shared/i18n'
import type { RunView, StepState } from '../../shared/runtime'
import { Dialog } from '../app/Dialogs'
import { effortLabel } from '../app/GPTPicker'
import { serverMessage } from '../serverMessage'
import { pending, type useQueue } from './useQueue'
import './queue.css'

type Props = { queue: ReturnType<typeof useQueue>; notice: string; close: () => void; studio: () => void }
type Group = 'attention' | 'active' | 'finished'
type Filter = 'all' | Group
type Presentation = { label: [string, string]; icon: LucideIcon; group: Group }
const states: Record<StepState, Presentation> = {
  success: { label: ['완료', 'Completed'], icon: CircleCheck, group: 'finished' },
  stopped: { label: ['중단', 'Stopped'], icon: CircleStop, group: 'finished' },
  running: { label: ['실행 중', 'Running'], icon: CircleDashed, group: 'active' },
  waiting: { label: ['대기', 'Queued'], icon: Clock3, group: 'active' },
  uncertain: { label: ['전송 확인 필요', 'Check delivery'], icon: CirclePause, group: 'attention' },
  choosing: { label: ['선택 대기', 'Choose an image'], icon: MousePointerClick, group: 'attention' },
  failed: { label: ['실패', 'Failed'], icon: CircleAlert, group: 'attention' },
}

function Status({ state }: { state: StepState }) {
  const { icon: Icon, label } = states[state]
  return (
    <span className="run-state" data-state={state}>
      <Icon size={14} />
      {t(...label)}
    </span>
  )
}

export function RunQueue({ queue, notice, close, studio }: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const filters = [
    ['all', t('전체', 'All')],
    ['attention', t('확인 필요', 'Needs attention')],
    ['active', t('진행 중', 'Active')],
    ['finished', t('종료', 'Finished')],
  ] as const
  const groups: Record<Filter, RunView[]> = { all: queue.runs, active: [], attention: [], finished: [] }
  for (const run of queue.runs) {
    const group = states[run.state].group
    const needsReview =
      group === 'active' && run.steps.some((step) => states[step.state].group === 'attention')
    groups[needsReview ? 'attention' : group].push(run)
  }
  const visible = groups[filter]
  return (
    <Dialog title={t('실행 대기열', 'Run queue')} close={close}>
      <div className="run-queue">
        <div className="queue-filters" role="group" aria-label={t('실행 상태 필터', 'Filter runs')}>
          {filters.map(([id, label]) => (
            <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label} <b>{groups[id].length}</b>
            </button>
          ))}
        </div>
        {notice && (
          <p className="queue-notice" role="status">
            {notice}
          </p>
        )}
        {queue.offline && (
          <p className="queue-notice" role="status">
            <WifiOff size={16} />
            {t(
              '서버에 다시 연결 중입니다. 최신 상태가 아닐 수 있습니다.',
              'Reconnecting to the server… Status may be out of date.',
            )}
          </p>
        )}
        {queue.runs.some((r) => r.state === 'uncertain') && (
          <p className="queue-notice" role="alert">
            <CirclePause size={16} />
            {t(
              'GPT 전송을 일시 정지했습니다. 사용량과 결과를 확인한 뒤 재시도하거나 실행을 중단하세요.',
              'GPT dispatch paused. Check usage and results before retrying or stopping the run.',
            )}
          </p>
        )}
        <div
          className="queue-list"
          key={filter}
          role="region"
          aria-label={t('실행 기록', 'Run history')}
          tabIndex={visible.length ? 0 : undefined}
        >
          {!queue.offline && !visible.length && (
            <div className="queue-empty" role="status">
              <ListChecks size={28} />
              {queue.runs.length ? (
                <>
                  <strong>{t('이 상태에 해당하는 작업이 없습니다.', 'No runs match this filter.')}</strong>
                  <button onClick={() => setFilter('all')}>{t('전체 작업 보기', 'Show all runs')}</button>
                </>
              ) : (
                <>
                  <strong>{t('아직 실행한 작업이 없습니다.', 'No runs yet.')}</strong>
                  <p>
                    {t(
                      '노드나 Canvas를 실행하면 여기에서 진행 상황을 볼 수 있습니다.',
                      'Run a node or canvas to track its progress here.',
                    )}
                  </p>
                </>
              )}
            </div>
          )}
          {visible.map((run) => (
            <RunRecord key={run.id} run={run} queue={queue} studio={studio} />
          ))}
        </div>
      </div>
    </Dialog>
  )
}

function RunRecord({ run, queue, studio }: Pick<Props, 'queue' | 'studio'> & { run: RunView }) {
  const completed = run.steps.filter((step) => step.state === 'success').length
  const details = run.steps.filter(
    (step) => step.resultText || !['success', 'stopped', 'waiting'].includes(step.state),
  )
  const created = new Date(run.created)
  return (
    <article className="run-record" aria-label={run.name}>
      <div className="run-summary">
        <div>
          <h3>{run.name}</h3>
          <time dateTime={created.toISOString()}>
            {created.toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'medium' })}
          </time>
        </div>
        <Status state={run.state} />
        {pending(run) && (
          <button className="run-stop" onClick={() => queue.action(run.id, 'cancel')}>
            <Square size={12} />
            {t('실행 중단', 'Stop')}
          </button>
        )}
      </div>
      <div className="run-progress">
        <progress
          max={run.steps.length}
          value={completed}
          aria-label={run.name + t(' 완료한 단계', ' completed steps')}
        />
        <span>
          {t('단계 ', 'Steps ')}
          {completed}/{run.steps.length}
        </span>
      </div>
      {run.detached && (
        <button className="run-earlier" onClick={studio}>
          <Images />
          {t('이전 입력의 결과 보기', 'View earlier results')} · Result Studio
        </button>
      )}
      {details.map((step) => (
        <section key={step.id} className="run-step">
          <div>
            <strong>{step.title}</strong>
            {(details.length > 1 || step.state !== run.state) && <Status state={step.state} />}
          </div>
          {step.resultText && <p>{step.resultText}</p>}
          {step.error && <p className="run-error">{serverMessage(step.error.replace(/^「.*?」 /, ''))}</p>}
          {step.attempt && (
            <details>
              <summary>{t('이전 요청 보기', 'View previous request')}</summary>
              <p>
                {[
                  step.attempt.model,
                  step.attempt.effort && effortLabel(step.attempt.effort),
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
          {step.state === 'choosing' && (
            <>
              <p>
                {t(
                  '이미지를 선택하면 해당 이미지로 실행을 이어갑니다.',
                  'The run will continue with the image you select.',
                )}
              </p>
              <div className="run-candidates">
                {step.candidates?.map((asset, i) => (
                  <button
                    key={asset}
                    onClick={() => queue.action(run.id, 'choose', { node: step.id, asset })}
                  >
                    <img
                      src={'/api/assets/' + encodeURIComponent(asset) + '/thumb?size=small'}
                      loading="lazy"
                      alt={t('후보 ', 'Candidate ') + (i + 1)}
                    />
                    <span aria-hidden="true">{i + 1}</span>
                  </button>
                ))}
              </div>
            </>
          )}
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
              <RotateCcw />
              {t('확인 후 재시도', 'Review and retry')}
            </button>
          )}
        </section>
      ))}
    </article>
  )
}
