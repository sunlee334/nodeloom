import type { ReactNode } from 'react'
import { X, KeyRound, RefreshCw } from 'lucide-react'
import { usd } from '../api'
import { t } from '../../shared/i18n'
import { serverMessage } from '../serverMessage'
import type { Canvas, Status, GPTDefaults } from '../../shared/model'
import { GPTPicker } from './GPTPicker'

export type Close = { close: () => void }
export type PanelProps = Close & { feedback: ReactNode }

export function showModal(dialog: HTMLDialogElement | null) {
  if (!dialog) return
  dialog.showModal()
  dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus({ preventScroll: true })
  return () => dialog.close()
}
export function Dialog({
  title,
  close,
  children,
  wide = false,
  feedback,
  locked = false,
}: { title: string; children: ReactNode; wide?: boolean; feedback?: ReactNode; locked?: boolean } & Close) {
  return (
    <dialog
      className="shade"
      ref={showModal}
      aria-label={title}
      onCancel={(e) => (locked ? e.preventDefault() : close())}
      onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (!locked && e.target === e.currentTarget) close()
      }}
    >
      <section className={'dialog' + (wide ? ' wide' : '')}>
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label={t('닫기', 'Close')} onClick={close} disabled={locked}>
            <X />
          </button>
        </header>
        {children}
      </section>
      {feedback}
    </dialog>
  )
}
type SettingsProps = PanelProps & {
  status: Status
  canvas: Canvas
  defaults?: GPTDefaults
  setDefaults: (next: GPTDefaults) => void
  refresh: () => void
}

export function Settings({ close, feedback, status, canvas, defaults, setDefaults, refresh }: SettingsProps) {
  if (status.chatgpt) {
    const { models, error } = status.chatgpt
    const connected = !!models.length && !error
    return (
      <Dialog title={t('ChatGPT 설정', 'ChatGPT settings')} close={close} feedback={feedback}>
        <div className="gpt-settings">
          <div className="row">
            <span className="gpt-connection" data-connected={connected} role="status">
              {connected
                ? t('ChatGPT 구독 연결됨', 'ChatGPT subscription connected')
                : t('ChatGPT 연결 확인 필요', 'Check your ChatGPT connection')}
            </span>
            <button onClick={refresh}>
              <RefreshCw />
              {t('모델 새로고침', 'Refresh models')}
            </button>
          </div>
          {!connected && (
            <div className="gpt-error">
              {error ? serverMessage(error) : t('사용 가능한 모델이 없습니다.', 'No models available.')}
              {status.chatgpt.connection === 'docker' ? (
                <p>
                  {t(
                    'Docker 연결 서비스에서 ChatGPT 기기 로그인을 완료한 후 모델을 새로고침하세요.',
                    'Complete device sign-in on the Docker service, then refresh the models.',
                  )}
                </p>
              ) : (
                <p>
                  {t('Mac 터미널에서 ', 'In Terminal on your Mac, run ')}
                  <code>codex login</code>
                  {t(
                    '으로 ChatGPT에 로그인한 뒤 Nodeloom 폴더에서 ',
                    ' to sign in with ChatGPT. In the Nodeloom folder, run ',
                  )}
                  <code>npm run chatgpt</code>
                  {t('를 실행하고 모델을 새로고침하세요.', ', then refresh the models.')}
                </p>
              )}
            </div>
          )}
          <p>
            {t(
              '모든 캔버스에 적용합니다. 노드에서 ‘기본’을 선택하면 이 설정을 따릅니다.',
              'These settings apply to all canvases. Choose “Default” on a node to use them.',
            )}
          </p>
          <h3>{t('이미지 생성 및 편집', 'Image generation and editing')}</h3>
          <GPTPicker
            label={t('이미지 기본', 'Default image')}
            models={models}
            choice={defaults?.image}
            onChange={(image) => setDefaults({ ...defaults, image })}
          />
          <p>
            {t(
              '선택한 GPT가 내장 이미지 도구를 사용합니다. 요청한 비율과 품질은 결과와 다를 수 있습니다.',
              'The selected GPT uses the built-in image tool. Aspect ratio and quality may vary.',
            )}
          </p>
          <h3>{t('AI Assistant 및 이미지 분석', 'AI Assistant and image analysis')}</h3>
          <GPTPicker
            label={t('텍스트 기본', 'Default text')}
            models={models}
            choice={defaults?.text}
            onChange={(text) => setDefaults({ ...defaults, text })}
          />
          <p>
            {t(
              '추론 강도(Effort)를 높이면 응답 시간이 길어질 수 있습니다.',
              'Higher reasoning effort can take longer.',
            )}
          </p>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog title={t('설정 및 사용량', 'Settings and usage')} close={close} feedback={feedback}>
      <div className="statusline">
        <KeyRound />
        OpenAI <b>{status.key ? t('API 키 설정됨', 'API key set') : t('API 키 필요', 'API key required')}</b>
      </div>
      {!status.key && (
        <p>
          {t('Nodeloom 폴더의 ', 'In Nodeloom’s ')}
          <code>.env</code>
          {t('에 ', ' file, set ')}
          <code>OPENAI_API_KEY</code>
          {t(
            '를 설정한 뒤 서버를 다시 시작하세요. 키가 없어도 가져오기, 편집, 비교, 로컬 확대와 다운로드를 사용할 수 있습니다.',
            ', then restart the server. Import, editing, comparison, local upscaling and downloads work without a key.',
          )}
        </p>
      )}
      <p>
        {t(
          '이미지 생성과 분석, AI Assistant 실행 시 해당 프롬프트와 연결된 이미지가 OpenAI로 전송됩니다. API 비용은 계정의 크레딧과 결제 설정을 따릅니다.',
          'Image generation, analysis and AI Assistant send your prompt and linked images to OpenAI. API charges depend on your credits and billing settings.',
        )}
      </p>
      <div className="stats">
        <div>
          {t('현재 캔버스', 'Current canvas')}
          <b>{usd(status.costs[canvas.id] ?? 0)}</b>
        </div>
        <div>
          {t('이번 달 전체', 'This month')}
          <b>{usd(status.month)}</b>
        </div>
      </div>
      <p>
        {t(
          'Nodeloom에서 기록한 사용량 기준의 추정치입니다. 잔여 크레딧은 ',
          'Nodeloom estimates these costs using recorded usage. Check your remaining credits ',
        )}
        <a
          href="https://platform.openai.com/settings/organization/billing/credit-grants"
          target="_blank"
          rel="noreferrer"
        >
          {t('OpenAI에서 확인', 'at OpenAI')}
        </a>
        {t('하세요.', '.')}
      </p>
      <p>
        {t('이미지', 'Images')}　{status.imageModel}
        <br />
        {t('텍스트', 'Text')}　{status.textModel}
        <br />
        {t('Upscaler　ESRGAN Slim · 로컬 2×', 'Upscaler　ESRGAN Slim · Local 2×')}
      </p>
    </Dialog>
  )
}
