import { useId, useRef, useState, type ComponentType } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import {
  ArrowRight,
  Bot,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Download,
  FolderOpen,
  Frame,
  GitMerge,
  Image as ImageIcon,
  ImagePlus,
  Images,
  Layers,
  LoaderCircle,
  Maximize2,
  NotebookPen,
  Play,
  RefreshCw,
  ScanEye,
  Scaling,
  SlidersHorizontal,
  Sparkles,
  SquareArrowOutUpRight,
  Text,
  Upload,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react'
import type { Asset, Block, Kind, Phase } from '../../../shared/model'
import { t } from '../../../shared/i18n'
import { GPTPicker } from '../../app/GPTPicker'
import { inputs, requestPreview } from '../../../shared/graph/engine'
import { generationGuidance, imageRole, imageRoles } from '../../../shared/graph/campaign'
import { nodeCatalog } from '../../../shared/graph/nodeTypes'
import { guideResult, useBlocks, useImageChoice, type BodyProps } from './context'
import { Compare } from './Compare'
import { PromptEditor } from './PromptEditor'
import './blocks.css'

type BlockLayout = {
  width: number
  icon: LucideIcon
  action?: [string, string]
  body?: ComponentType<BodyProps>
}
const layouts: Record<Kind, BlockLayout> = {
  image: { width: 240, icon: ImageIcon, body: ImageInput },
  prompt: { width: 280, icon: Text, body: PromptEditor },
  generate: { width: 340, icon: Sparkles, body: Generator, action: ['이미지 생성', 'Generate image'] },
  assistant: { width: 300, icon: Bot, body: TextProcessor, action: ['작성하기', 'Write'] },
  analyze: { width: 300, icon: ScanEye, body: TextProcessor, action: ['이미지 분석', 'Analyze image'] },
  merge: { width: 300, icon: GitMerge, body: TextProcessor, action: ['텍스트 합치기', 'Merge text'] },
  compare: { width: 420, icon: Columns2, body: Compare },
  upscale: { width: 280, icon: Scaling, body: Upscaler, action: ['확대하기', 'Upscale'] },
  output: { width: 280, icon: Download, body: Output },
  note: { width: 240, icon: NotebookPen, body: Note },
  group: { width: 300, icon: Frame },
}

const phaseLabel: Record<Phase, [string, string]> = {
  waiting: ['대기', 'Waiting'],
  running: ['실행 중', 'Running'],
  choosing: ['선택 대기', 'Pick an image'],
  success: ['완료', 'Done'],
  failed: ['실패', 'Failed'],
  stopped: ['중지', 'Stopped'],
}

export function BlockView({ id, data: nodeData, selected, isConnectable }: NodeProps<Block>) {
  const { nodesById, patch, inspect, phase, assets } = useBlocks()
  const data = nodesById.get(id)?.data ?? nodeData
  const [renaming, setRenaming] = useState(false)
  const { title, input, output } = nodeCatalog[data.kind]
  const { icon: Icon, width, body: Body } = layouts[data.kind]
  const state = phase[id]
  const needsRun = data.stale && !!layouts[data.kind].action
  const label = data.title || title
  const group = data.kind === 'group'
  const fold = data.collapsed ? t('노드 펼치기', 'Expand node') : t('노드 접기', 'Collapse node')
  const Fold = data.collapsed ? ChevronRight : ChevronDown
  return (
    <div
      className={'nl-block nl-' + data.kind + (selected ? ' nl-selected' : '')}
      style={{ width: group ? '100%' : width }}
      data-kind={data.kind}
    >
      {input && (
        <Handle
          type="target"
          position={Position.Left}
          isConnectable={isConnectable}
          className={'nl-port nl-port-' + (input === 'both' ? 'image' : input)}
        />
      )}
      <div className="nl-head">
        <span className="nl-glyph" title={title}>
          <Icon size={16} strokeWidth={1.85} />
        </span>
        {renaming ? (
          <input
            className="nl-title-input nodrag"
            autoFocus
            defaultValue={label}
            aria-label={t('노드 이름', 'Node name')}
            onFocus={(e) => e.target.select()}
            onBlur={(e) => {
              const value = e.target.value.trim()
              if (value && value !== label) patch(id, { title: value })
              setRenaming(false)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') setRenaming(false)
            }}
          />
        ) : (
          <strong
            className="nl-title"
            title={label + t(' · 더블클릭하여 이름 바꾸기', ' · Double-click to rename')}
            onDoubleClick={(e) => {
              e.stopPropagation()
              setRenaming(true)
            }}
          >
            {label}
          </strong>
        )}
        {!renaming && (state || needsRun) && (
          <span className={'nl-phase nl-' + state}>
            {needsRun && (!state || state === 'success')
              ? t('재실행 필요', 'Run again')
              : t(...phaseLabel[state])}
          </span>
        )}
        <button
          className="nodrag"
          title={t('상세 설정', 'Node settings')}
          aria-label={label + t(' 상세 설정', ' settings')}
          onClick={() => inspect(id)}
        >
          <SlidersHorizontal size={15} />
        </button>
        {!group && (
          <button
            className="nodrag"
            title={fold}
            aria-label={fold}
            aria-expanded={!data.collapsed}
            onClick={() => patch(id, { collapsed: !data.collapsed })}
          >
            <Fold size={16} />
          </button>
        )}
      </div>
      {!data.collapsed && Body && (
        <div className="nl-body">
          {data.pinnedInput && (
            <div className="nl-row nl-pinned nodrag">
              {assets[data.pinnedInput] && <img alt="" src={assets[data.pinnedInput].thumb} />}
              {t('복원한 입력 1장 고정', 'Restored input pinned')}
              <button
                onClick={() => patch(id, { pinnedInput: undefined })}
                aria-label={t('입력 고정 해제', 'Unpin input')}
              >
                {t('해제', 'Unpin')}
              </button>
            </div>
          )}
          <Body id={id} data={data} />
        </div>
      )}
      {output && (
        <Handle
          type="source"
          position={Position.Right}
          isConnectable={isConnectable}
          className={'nl-port nl-port-' + output}
        />
      )}
    </div>
  )
}

function ImageInput({ id, data }: BodyProps) {
  const { assets, library, upload, patch } = useBlocks()
  const role = imageRole(data.role)
  const options = role?.options
  const file = useRef<HTMLInputElement>(null)
  const asset = assets[data.assetId ?? '']
  const info = data.product && data.product.assetId === data.assetId ? data.product : undefined
  const details = info?.details ?? ''
  const add = () => file.current?.click()
  return (
    <>
      <input
        type="file"
        aria-label={t('이미지 업로드', 'Upload image')}
        ref={file}
        hidden
        accept="image/*"
        onChange={(e) => {
          const image = e.target.files?.[0]
          if (image) upload(id, image)
          e.target.value = ''
        }}
      />
      {asset ? (
        <Preview asset={asset} />
      ) : (
        <button className="nl-drop nodrag" onClick={add}>
          <ImagePlus size={26} />
          <b>{t('이미지 추가', 'Add image')}</b>
          <span>{t('클릭하거나 파일을 드롭하세요', 'Click or drop a file here')}</span>
        </button>
      )}
      <div className="nl-row nl-image-tools nodrag">
        {asset ? (
          <>
            <ImageRole id={id} data={data} />
            <button
              onClick={add}
              title={t('이미지 교체', 'Replace image')}
              aria-label={t('이미지 교체', 'Replace image')}
            >
              <Upload size={15} />
            </button>
          </>
        ) : null}
        <button
          title={t('라이브러리에서 선택', 'Choose from library')}
          aria-label={t('라이브러리에서 선택', 'Choose from library')}
          onClick={() => library(id)}
        >
          <FolderOpen size={16} />
          {!asset && t('라이브러리에서 선택', 'Choose from library')}
        </button>
      </div>
      {asset && options && (
        <div
          className="nl-row nl-preserve nodrag"
          role="group"
          aria-label={t('광고 보존 옵션', 'Ad preservation settings')}
        >
          <span>{t('광고 유지', 'In ads')}</span>
          {options.map(({ key, label }) => (
            <label className="nl-reference" key={key}>
              <input
                type="checkbox"
                checked={data.preserve?.[key] !== false}
                onChange={(e) => patch(id, { preserve: { ...data.preserve, [key]: e.target.checked } })}
              />
              {t(...label)}
            </label>
          ))}
        </div>
      )}
      {asset && role?.role === '제품' && (
        <details key={asset.id} className="nl-product nodrag">
          <summary>
            {t('광고 제품 설명', 'Product details for ads')}
            {details && ' · ' + details.length}
          </summary>
          <textarea
            className="nl-text nowheel"
            aria-label={t('광고 제품 설명', 'Product details for ads')}
            placeholder={t('제품명, 용량, 라벨과 사용 방법', 'Name, size, label and usage')}
            rows={3}
            maxLength={4096}
            value={details}
            onChange={(e) =>
              patch(id, {
                product: e.target.value || info?.category
                  ? { ...info, assetId: asset.id, details: e.target.value }
                  : undefined,
              })
            }
          />
        </details>
      )}
    </>
  )
}

function positionRoleList(list: HTMLDivElement | null) {
  if (!list) return
  const canvasTop = list.closest('.react-flow')?.getBoundingClientRect().top ?? 0
  if (list.getBoundingClientRect().top < canvasTop) list.dataset.below = ''
}

function ImageRole({ id, data }: BodyProps) {
  const { patch } = useBlocks()
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const currentRole = imageRole(data.role)
  const selected = currentRole ? imageRoles.indexOf(currentRole) : -1
  const [active, setActive] = useState<number>()
  const open = active !== undefined
  function choose(role: string) {
    setActive(undefined)
    if (role !== data.role) patch(id, { role })
  }
  return (
    <div className="nl-role nopan">
      <input
        ref={input}
        role="combobox"
        aria-label={t('이미지 역할', 'Image role')}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? listId + '-' + active : undefined}
        autoComplete="off"
        placeholder={t('역할 지정', 'Assign role')}
        value={data.role ?? ''}
        onChange={(e) => choose(e.target.value)}
        onClick={() => setActive(selected)}
        onBlur={() => setActive(undefined)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.metaKey || e.ctrlKey) return
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const current = active ?? selected
            const last = imageRoles.length - 1
            if (e.key === 'ArrowUp') setActive(current <= 0 ? last : current - 1)
            else setActive(current === last ? 0 : current + 1)
          } else if (open && e.key === 'Enter' && active >= 0) {
            e.preventDefault()
            choose(imageRoles[active].role)
          } else if (open && e.key === 'Escape') {
            e.preventDefault()
            setActive(undefined)
          }
        }}
      />
      <button
        aria-label={t('역할 목록', 'Role options')}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-expanded={open}
        tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          input.current?.focus()
          setActive(open ? undefined : selected)
        }}
      >
        <ChevronDown size={15} />
      </button>
      {open && (
        <div
          ref={positionRoleList}
          className="nl-options nowheel"
          id={listId}
          role="listbox"
          aria-label={t('기본 역할', 'Preset roles')}
        >
          {imageRoles.map(({ role, english }, index) => (
            <button
              key={role}
              id={listId + '-' + index}
              role="option"
              aria-selected={index === selected}
              data-active={index === active}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => choose(role)}
            >
              {t(role, english)}
              {index === selected && <Check size={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Preview({ asset, sample, extractFrom }: { asset: Asset; sample?: boolean; extractFrom?: string }) {
  const { preview, extract, studio, busy } = useBlocks()
  return (
    <div
      className="nl-preview"
      onDoubleClick={(e) => {
        e.stopPropagation()
        preview(asset.id)
      }}
    >
      <img src={asset.thumb} draggable={false} alt={asset.name} />
      {(sample || asset.sample) && <span className="nl-sample">{t('예시', 'Sample')}</span>}
      <span className="nl-dim">
        {asset.width} × {asset.height}
      </span>
      <div className="nl-over nodrag">
        <button
          disabled={busy}
          onClick={() => studio(asset.id)}
          title={t('Result Studio에서 보기', 'Open in Result Studio')}
          aria-label={t('Result Studio에서 보기', 'Open in Result Studio')}
        >
          <Images size={15} />
        </button>
        {extractFrom && (
          <button
            onClick={() => extract(asset.id, extractFrom)}
            title={t('Image 노드로 꺼내기', 'Extract as an Image node')}
            aria-label={t('Image 노드로 꺼내기', 'Extract as an Image node')}
          >
            <SquareArrowOutUpRight size={15} />
          </button>
        )}
        <button
          onClick={() => preview(asset.id)}
          title={t('전체 화면', 'Full screen')}
          aria-label={t('전체 화면', 'Full screen')}
        >
          <Maximize2 size={15} />
        </button>
      </div>
    </div>
  )
}

function Results({ id, data, selected, pick }: BodyProps & ReturnType<typeof useImageChoice>) {
  const { assets, preview, phase, extract } = useBlocks()
  const history = (phase[id] === 'choosing' ? data.batch : data.history) ?? data.batch ?? []
  const current = assets[selected ?? ''] ?? assets[history[0]]
  if (!current) return null
  return (
    <>
      <Preview asset={current} extractFrom={history.length > 1 ? undefined : id} sample={data.sample} />
      {history.length > 1 && (
        <div className="nl-row nodrag nopan">
          <div className="nl-gallery nowheel">
            {history.map(
              (key, i) =>
                assets[key] && (
                  <button
                    key={key + i}
                    title={assets[key].name + t(' · 캔버스로 끌어 꺼내기', ' · Drag onto the canvas')}
                    aria-label={t('시안 ', 'Variation ') + (i + 1)}
                    aria-pressed={key === current.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/nodeloom-asset', key)
                      e.dataTransfer.effectAllowed = 'copy'
                    }}
                    onClick={() => pick(key)}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      preview(key)
                    }}
                  >
                    <img src={assets[key].thumb} alt="" draggable={false} />
                    {key === current.id && <Check size={13} strokeWidth={3} />}
                  </button>
                ),
            )}
          </div>
          <button
            className="nl-extract"
            title={t('Image 노드로 꺼내기', 'Extract as an Image node')}
            onClick={() => extract(current.id, id)}
          >
            <SquareArrowOutUpRight size={14} />
            {t('꺼내기', 'Extract')}
          </button>
        </div>
      )}
    </>
  )
}

function Action({ id, data, selected }: BodyProps & { selected?: string }) {
  const { phase, busy, run, resume } = useBlocks()
  const action = layouts[data.kind].action
  const label = action ? t(...action) : t('실행', 'Run')
  const running = phase[id] === 'running'
  const Icon = running ? LoaderCircle : data.kind === 'generate' ? Sparkles : Play
  const chosen = selected ?? data.batch?.[0]
  if (phase[id] === 'choosing')
    return (
      <button className="nl-action nodrag" disabled={!chosen} onClick={() => chosen && resume(id, chosen)}>
        {t('선택한 이미지로 계속', 'Continue with selected image')} <ArrowRight size={16} />
      </button>
    )
  return (
    <div className="nl-row nl-actions nodrag">
      <button className="nl-action" disabled={busy} onClick={() => run(id, data.sample && !data.partial)}>
        <Icon size={16} className={running ? 'nl-spinner' : ''} />
        {running ? t('실행 중…', 'Running…') : label}
      </button>
      {(data.signature || data.sample || data.partial) && data.kind !== 'merge' && (
        <button
          className="nl-again"
          disabled={busy}
          title={t('같은 설정으로 다시 생성', 'Regenerate with the same settings')}
          aria-label={t('다시 생성', 'Regenerate')}
          onClick={() => run(id, true)}
        >
          <RefreshCw size={15} />
        </button>
      )}
    </div>
  )
}

function Model({ id, data }: BodyProps) {
  const { patch, status, defaults, graph } = useBlocks()
  if (status.chatgpt) {
    const image = data.kind === 'generate'
    const { models } = status.chatgpt
    const requiresVision = data.kind === 'analyze' ||
      (image && models.some((model) => !model.vision) && inputs(graph, id).images.length > 0)
    return (
      <div className="nl-gpt-settings">
        <GPTPicker
          label={
            image
              ? t('이미지 생성', 'Image generation')
              : data.kind === 'analyze'
                ? t('이미지 분석', 'Image analysis')
                : 'AI Assistant'
          }
          models={models}
          requiresVision={requiresVision}
          defaults={image ? defaults?.image : defaults?.text}
          choice={data.gpt}
          onChange={(gpt) => patch(id, { gpt })}
        />
        {(image || data.kind === 'analyze') && (
          <label className="nl-reference nodrag">
            <input
              type="checkbox"
              checked={!!data.optimizeReferences}
              onChange={(event) => patch(id, { optimizeReferences: event.target.checked })}
            />
            {t('참조 최적화 · 1,536px', 'Optimize references · 1,536 px')}
          </label>
        )}
      </div>
    )
  }
  if (data.kind === 'generate') {
    const models = new Map([
      ['gpt-image-2.6-flare', 'GPT Image · Flare'],
      ['gpt-image-2.6-sunburst', 'GPT Image · Sunburst'],
    ])
    for (const model of [status.imageModel, data.model])
      if (model && !models.has(model)) models.set(model, model)
    return (
      <label className="nl-field nl-model" title={t('이미지 모델', 'Image model')}>
        <Box size={14} />
        <select
          aria-label={t('이미지 모델', 'Image model')}
          value={data.model ?? status.imageModel}
          onChange={(e) => patch(id, { model: e.target.value })}
        >
          {[...models].map(([model, label]) => (
            <option key={model} value={model}>
              {label}
            </option>
          ))}
        </select>
        <ChevronDown size={13} />
      </label>
    )
  }
  return (
    <label className="nl-field nl-model" title={t('텍스트 모델', 'Text model')}>
      <Box size={14} />
      <input aria-label={t('텍스트 모델', 'Text model')} readOnly value={data.model ?? status.textModel} />
    </label>
  )
}

function CampaignWarning({ id, data }: BodyProps) {
  const { graph, patch } = useBlocks()
  if (!data.campaign && !data.shotProductId && !graph.nodes.some((n) => n.data.kind === 'prompt' && n.data.shotProductId)) return null
  const { warning, rebindProduct, rebindSource } = requestPreview(graph, id)
  if (!warning) return null
  return (
    <>
      <small className="nl-alert">{warning}</small>
      {rebindProduct && (
        <button className="nodrag" onClick={() => patch(rebindSource ?? id, { shotProductId: rebindProduct })}>
          {t('이 장면 지시를 새 제품에 적용', 'Apply these directions to the new product')}
        </button>
      )}
    </>
  )
}

function Generator({ id, data }: BodyProps) {
  const { patch, status, phase, characterSheet } = useBlocks()
  const choice = useImageChoice(id, data)
  const guidance = generationGuidance(data)
  const dimensions =
    data.ratio === '2:3' ? '1024 × 1536' : data.ratio === '3:2' ? '1536 × 1024' : '1024 × 1024'
  const quality = (
    <label
      className="nl-field nl-quality"
      title={
        status.chatgpt
          ? t('요청할 이미지 품질', 'Requested image quality')
          : t('이미지 품질', 'Image quality')
      }
    >
      <WandSparkles size={14} />
      <select
        aria-label={t('품질', 'Quality')}
        value={data.quality ?? 'medium'}
        onChange={(e) => patch(id, { quality: e.target.value })}
      >
        <option value="low">{t('낮음', 'Low')}</option>
        <option value="medium">{t('보통', 'Medium')}</option>
        <option value="high">{t('높음', 'High')}</option>
      </select>
      <ChevronDown size={13} />
    </label>
  )
  return (
    <>
      <Results id={id} data={data} {...choice} />
      {guideResult(data, phase[id]) && (
        <button className="nodrag" onClick={() => characterSheet(id)}>
          <Images size={16} />
          {t('비교표 보기', 'View contact sheet')}
        </button>
      )}
      <PromptEditor id={id} data={data} />
      <div className="nl-row nodrag">
        <label
          className="nl-reference"
          title={t(
            '인물 역할의 참조 사진을 얼굴 기준으로 사용합니다.',
            'Use Person references for facial identity.',
          )}
        >
          <input
            type="checkbox"
            checked={guidance.facePriority}
            onChange={(e) => patch(id, { guidance: { ...guidance, facePriority: e.target.checked } })}
          />
          {t('얼굴 우선', 'Face priority')}
        </label>
        <label
          className="nl-reference"
          title={t(
            '과한 보정을 피하고 빛과 질감을 살립니다.',
            'Keep natural light and texture without heavy retouching.',
          )}
        >
          <input
            type="checkbox"
            checked={guidance.naturalPhoto}
            onChange={(e) => patch(id, { guidance: { ...guidance, naturalPhoto: e.target.checked } })}
          />
          {t('자연스러운 사진', 'Natural photo')}
        </label>
      </div>
      <label className="nl-reference nl-campaign nodrag">
        <input
          type="checkbox"
          checked={!!data.campaign}
          onChange={(e) => patch(id, { campaign: e.target.checked })}
        />
        {t('광고 모드 · 인물과 제품 참조', 'Ad mode · Person and product references')}
      </label>
      <CampaignWarning id={id} data={data} />
      <div className={status.chatgpt ? 'nl-gpt-image nodrag' : 'nl-row nodrag'}>
        <Model id={id} data={data} />
        <label
          className="nl-field"
          title={status.chatgpt ? t('요청할 화면 비율', 'Requested aspect ratio') : dimensions}
        >
          <Frame size={14} />
          <select
            aria-label={t('화면 비율', 'Aspect ratio')}
            value={data.ratio ?? '1:1'}
            onChange={(e) => patch(id, { ratio: e.target.value })}
          >
            <option value="1:1">1:1</option>
            <option value="2:3">2:3</option>
            <option value="3:2">3:2</option>
          </select>
          <ChevronDown size={13} />
        </label>
        <label className="nl-field" title={t('생성 수', 'Image count')}>
          <Images size={14} />
          <select
            aria-label={t('생성 수', 'Image count')}
            value={data.count ?? 1}
            onChange={(e) => patch(id, { count: Number(e.target.value) })}
          >
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((count) => (
              <option key={count} value={count}>
                {t(count + '장', String(count))}
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </label>
        {status.chatgpt && quality}
      </div>
      <div className="nl-row nodrag">
        {!status.chatgpt && quality}
        <div className="nl-segments" role="group" aria-label={t('결과 전달 방식', 'Output mode')}>
          {(
            [
              [
                'auto',
                'Auto',
                t(
                  '선택한 한 장을 전달합니다. 기본값은 첫 번째 이미지입니다.',
                  'Pass one image. The first is selected by default.',
                ),
              ],
              [
                'select',
                'Select',
                t(
                  '이미지를 선택할 때까지 다음 단계를 기다립니다.',
                  'Wait for your choice before continuing.',
                ),
              ],
              [
                'all',
                'All',
                t('이미지마다 다음 단계를 한 번씩 실행합니다.', 'Run the next step once for each image.'),
              ],
            ] as const
          ).map(([mode, label, help]) => (
            <button
              key={mode}
              title={help}
              aria-description={help}
              aria-pressed={(data.mode ?? 'auto') === mode}
              onClick={() => patch(id, { mode })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <Action id={id} data={data} selected={choice.selected} />
    </>
  )
}

function TextProcessor({ id, data }: BodyProps) {
  const { patch, inspect, reviewTraits } = useBlocks()
  const merge = data.kind === 'merge'
  const reference = data.kind === 'analyze' && data.character === 'reference'
  const hint = merge
    ? t('추가할 문장을 입력하세요.', 'Enter text to append.')
    : data.kind === 'analyze'
      ? t('이미지에서 어떤 특징을 찾을까요?', 'What should I look for in the image?')
      : t('문장 작성이나 번역을 요청하세요.', 'Ask for help writing or translating text.')
  return (
    <>
      <textarea
        className="nl-text nodrag nopan nowheel"
        aria-label={t('작업 지시', 'Instructions')}
        placeholder={hint}
        readOnly={reference}
        value={data.text ?? ''}
        onChange={(e) => patch(id, { text: e.target.value })}
      />
      <CampaignWarning id={id} data={data} />
      {reference && data.resultText ? (
        <button className="nl-action nodrag" onClick={() => reviewTraits(id)}>
          {t('추출한 특징 검토', 'Review extracted traits')} <ArrowRight size={16} />
        </button>
      ) : (
        data.resultText && <div className="nl-text nl-result nodrag nowheel">{data.resultText}</div>
      )}
      <div className="nl-row nodrag">
        {merge ? (
          <button onClick={() => inspect(id)}>
            <Layers size={15} />
            {t('입력 순서 변경', 'Reorder inputs')}
          </button>
        ) : (
          <Model id={id} data={data} />
        )}
      </div>
      <Action id={id} data={data} />
    </>
  )
}

function Upscaler({ id, data }: BodyProps) {
  const { graph, assets } = useBlocks()
  const choice = useImageChoice(id, data)
  const source = assets[inputs(graph, id).images[0]]
  return (
    <>
      {data.selected || data.batch?.length ? (
        <Results id={id} data={data} {...choice} />
      ) : source ? (
        <Preview asset={source} />
      ) : (
        <div className="nl-drop">
          <Scaling size={24} />
          {t('확대할 이미지를 연결하세요.', 'Connect an image to upscale.')}
        </div>
      )}
      <small className="nl-caption">
        {t('Mac에서 원본을 유지하고 2배로 확대합니다.', 'Create a 2× copy on your Mac.')}
      </small>
      <Action id={id} data={data} />
    </>
  )
}

function Output({ id, data }: BodyProps) {
  const { graph, assets, patch } = useBlocks()
  const options = inputs(graph, id)
    .images.map((key) => assets[key])
    .filter(Boolean)
  const asset = options.find((a) => a.id === data.selected) ?? options[0]
  if (!asset)
    return (
      <div className="nl-drop">
        <Download size={24} />
        {t('저장할 이미지를 연결하세요.', 'Connect an image to download.')}
      </div>
    )
  return (
    <>
      <Preview asset={asset} />
      {options.length > 1 && (
        <select
          className="nl-field nodrag"
          aria-label={t('내려받을 이미지', 'Image to download')}
          value={asset.id}
          onChange={(e) => patch(id, { selected: e.target.value })}
        >
          {options.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      )}
      <a
        className="nl-action nodrag"
        href={'/api/assets/' + encodeURIComponent(asset.id) + '/download'}
        download
      >
        <Download size={16} />
        {t('원본 다운로드', 'Download original')}
      </a>
    </>
  )
}

function Note({ id, data }: BodyProps) {
  const { patch } = useBlocks()
  return (
    <textarea
      className="nl-text nodrag nowheel nopan"
      value={data.text ?? ''}
      aria-label={t('메모', 'Note')}
      placeholder={t('메모를 남기세요.', 'Write a note.')}
      onChange={(e) => patch(id, { text: e.target.value })}
    />
  )
}
