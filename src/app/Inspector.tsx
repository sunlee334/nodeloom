import { useEffect, useMemo, useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import { X, Copy, Clock } from 'lucide-react'
import { api, usd, type Usage } from '../api'
import { requestPreview } from '../../shared/graph/engine'
import { language, t } from '../../shared/i18n'
import type { Asset, Canvas, Block } from '../../shared/model'
import { smallThumb } from './ImageGrid'
import { effortLabel } from './GPTPicker'
import type { Close } from './Dialogs'

export function Inspector({
  node,
  historyKey,
  canvas,
  assets,
  preview,
  toast,
  move,
  unlink,
  close,
}: {
  node: Block
  historyKey?: string
  canvas: Canvas
  assets: Record<string, Asset>
  preview: (id: string) => void
  toast: (message: string) => void
  move: (id: string, dir: number) => void
  unlink: (id: string) => void
} & Close) {
  const [rows, setRows] = useState<Usage[]>()
  const [historyFailed, setHistoryFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const flow = useReactFlow<Block>()
  const [side] = useState(() => {
    const { x, y, width } = flow.getNodesBounds([node.id])
    const middle = flow.flowToScreenPosition({ x: x + width / 2, y })
    return middle.x > window.innerWidth / 2 ? 'left' : 'right'
  })
  const [request, setRequest] = useState(0)
  const compiled = useMemo(() => requestPreview(canvas, node.id, request), [canvas, node.id, request])
  const links = canvas.edges.filter((e) => e.target === node.id)
  const references = node.data.assetId ? [node.data.assetId] : compiled.images
  const referenceLabel = t('참조 이미지', 'Reference images')
  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(compiled.text)
      toast(t('프롬프트를 복사했습니다.', 'Prompt copied.'))
    } catch {
      toast(t('프롬프트를 선택해 직접 복사하세요.', 'Select the prompt text and copy it manually.'))
    }
  }
  useEffect(() => {
    let current = true
    setHistoryFailed(false)
    api
      .usage(canvas.id, node.id)
      .then((records) => {
        if (current) setRows(records)
      })
      .catch(() => {
        if (current) setHistoryFailed(true)
      })
    return () => {
      current = false
    }
  }, [canvas.id, node.id, historyKey, node.data.history, retry])
  return (
    <aside className="inspector" data-side={side} aria-label={node.data.title}>
      <header>
        <h2>{node.data.title}</h2>
        <button className="icon" aria-label={t('닫기', 'Close')} onClick={close}>
          <X />
        </button>
      </header>
      {links.length > 0 && (
        <h3>
          {t('입력 연결', 'Inputs')} · {links.length}
        </h3>
      )}
      {links.map((e, i) => (
        <div key={e.id} className="listitem">
          <span>{canvas.nodes.find((n) => n.id === e.source)?.data.title}</span>
          <button
            disabled={!i}
            title={t('앞으로', 'Move up')}
            aria-label={t('앞으로', 'Move up')}
            onClick={() => move(e.id, -1)}
          >
            ↑
          </button>
          <button
            disabled={i === links.length - 1}
            title={t('뒤로', 'Move down')}
            aria-label={t('뒤로', 'Move down')}
            onClick={() => move(e.id, 1)}
          >
            ↓
          </button>
          <button title={t('연결 해제', 'Disconnect')} onClick={() => unlink(e.id)}>
            <X />
          </button>
        </div>
      ))}
      {references.length > 0 && (
        <>
          <h3 className="prompt-heading">
            {referenceLabel} · {references.length}
            {compiled.count > 1 && (
              <label className="row">
                {t('요청', 'Request')}
                <select value={compiled.index} onChange={(event) => setRequest(Number(event.target.value))}>
                  {Array.from({ length: compiled.count }, (_, index) => (
                    <option key={index} value={index}>
                      {index + 1} / {compiled.count}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </h3>
          <ol className="input-references" aria-label={referenceLabel}>
            {references.map((id, index) => {
              const asset = assets[id]
              return (
                <li key={id}>
                  <button disabled={!asset} onClick={() => preview(id)}>
                    <span>{index + 1}</span>
                    {asset ? (
                      <>
                        <img alt="" src={smallThumb(asset)} loading="lazy" />
                        <strong title={asset.name}>{asset.name}</strong>
                        <span>
                          {asset.width} × {asset.height}
                        </span>
                      </>
                    ) : (
                      t('이미지 정보 없음', 'Image unavailable')
                    )}
                  </button>
                </li>
              )
            })}
          </ol>
        </>
      )}
      {compiled.text && (
        <>
          <h3 className="prompt-heading">
            {t('최종 프롬프트', 'Final prompt')}
            <button aria-label={t('프롬프트 복사', 'Copy prompt')} onClick={copyPrompt}>
              <Copy />
              {t('복사', 'Copy')}
            </button>
          </h3>
          <p className="compiled">{compiled.text}</p>
        </>
      )}
      <h3>
        <Clock size={14} /> {t('실행 이력', 'Run history')} {rows && !historyFailed && '· ' + rows.length}
      </h3>
      {historyFailed && (
        <div role="alert">
          {t('실행 이력을 불러오지 못했습니다.', 'Could not load run history.')}
          <button onClick={() => setRetry((n) => n + 1)}>{t('다시 시도', 'Retry')}</button>
        </div>
      )}
      {rows?.map((r) => (
        <details key={r.id}>
          <summary>
            {new Date(r.created).toLocaleString(language())} ·{' '}
            {r.effort ? t('ChatGPT 구독', 'ChatGPT subscription') : usd(r.cost)}
          </summary>
          <p>
            {r.model}
            {r.effort && t(' · 추론 강도 ', ' · Reasoning effort ') + effortLabel(r.effort)}
          </p>
          <p>{r.prompt}</p>
          {r.text && (
            <>
              <h3>{t('텍스트 응답', 'Text response')}</h3>
              <p className="compiled">{r.text}</p>
            </>
          )}
          <pre>{JSON.stringify(r.usage, null, 2)}</pre>
        </details>
      ))}
      {!historyFailed && rows?.length === 0 && <p>{t('기록된 실행이 없습니다.', 'No runs recorded.')}</p>}
    </aside>
  )
}
