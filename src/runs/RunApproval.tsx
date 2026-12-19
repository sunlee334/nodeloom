import { CloudUpload, FolderOpen, ImageDown, Monitor, Play, Workflow } from 'lucide-react'
import { nodeCatalog } from '../../shared/graph/nodeTypes'
import { t } from '../../shared/i18n'
import type { Asset, Canvas, Scope } from '../../shared/model'
import { usd } from '../api'
import { Dialog } from '../app/Dialogs'
import type { useExecution } from './useExecution'
import './approval.css'

type Props = {
  title: string
  proposal: NonNullable<ReturnType<typeof useExecution>['proposal']>
  canvas: Canvas
  subscription: boolean
  assets: Record<string, Asset>
  close: () => void
  confirm: () => void
}

function destination(cost: number, subscription: boolean) {
  if (cost === 0)
    return {
      label: t('로컬 실행', 'Local run'),
      icon: Monitor,
      detail: t(
        'Mac에서 처리합니다. 입력을 OpenAI로 보내지 않습니다.',
        'This runs locally on your Mac. Nothing is sent to OpenAI.',
      ),
    }
  if (subscription)
    return {
      label: t('ChatGPT 구독', 'ChatGPT subscription'),
      icon: CloudUpload,
      detail: t(
        'OpenAI에 프롬프트와 연결한 이미지를 보냅니다. ChatGPT 구독 한도를 사용하며 유료 API로 전환하지 않습니다.',
        'Your prompt and connected images will go to OpenAI using your ChatGPT allowance. Nodeloom will never switch to API billing automatically.',
      ),
    }
  return {
    label: 'OpenAI API',
    icon: CloudUpload,
    price: t('약 ', 'About ') + usd(cost),
    detail: t(
      'OpenAI에 입력한 텍스트와 연결한 이미지를 보냅니다. 실제 비용은 입력과 응답에 따라 달라집니다.',
      'Your text and connected images will go to OpenAI. Charges depend on the input and response.',
    ),
  }
}

export function RunApproval({ title, proposal, canvas, subscription, assets, close, confirm }: Props) {
  const { count, options, optimized } = proposal
  const { label, icon: Icon, detail, price } = destination(count.cost, subscription)
  const targets: Record<Scope, string> = {
    node: t('대상 노드', 'Target'),
    selected: t(`선택 ${options.ids.length}개`, `Selection (${options.ids.length})`),
    until: t('끝 노드', 'End at'),
    from: t('시작 노드', 'Start at'),
    all: t('전체 Canvas', 'Entire canvas'),
  }
  const names = new Map(canvas.nodes.map(({ id, data }) => [id, data.title || nodeCatalog[data.kind].title]))
  const originals = [...new Set(optimized)]
    .map((id) => assets[id])
    .filter(Boolean)
    .map((asset) => asset.width + '×' + asset.height)
  return (
    <Dialog title={title} close={close}>
      <div className="run-approval">
        <div className="approval-scope">
          <div>
            <FolderOpen size={16} />
            <span>
              {canvas.project} / <strong>{canvas.name}</strong>
            </span>
          </div>
          <div>
            <Workflow size={16} />
            <span>{targets[options.scope]}</span>
            {options.scope !== 'all' && (
              <ul>
                {options.ids.map((id) => (
                  <li key={id}>{names.get(id) ?? id}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="approval-estimate">
          <strong>
            {t(
              `예상 요청 ${count.requests}건 · 생성 ${count.images}장`,
              `Estimated requests ${count.requests} · Images ${count.images}`,
            )}
          </strong>
          {price && <b>{price}</b>}
        </div>
        <div className="approval-destination">
          <Icon size={18} />
          <strong>{label}</strong>
        </div>
        <p>{detail}</p>
        {count.cost > 0 && subscription && optimized.length > 0 && (
          <p className="approval-optimized">
            <ImageDown size={16} />
            <span>
              {t(
                '최적화를 켠 노드는 최대 1,536px WebP 사본을 보냅니다.',
                'Nodes with optimization enabled send WebP copies up to 1,536 px.',
              )}
              {originals.length > 0 && <small>{t('원본 ', 'Originals ') + originals.join(', ')}</small>}
            </span>
          </p>
        )}
        <footer>
          <button onClick={close}>{t('취소', 'Cancel')}</button>
          <button className="solid" onClick={confirm}>
            <Play fill="currentColor" />
            {t('실행', 'Run')}
          </button>
        </footer>
      </div>
    </Dialog>
  )
}
