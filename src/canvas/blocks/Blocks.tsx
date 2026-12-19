import { useRef, useState, type ComponentType } from 'react'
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
import { inputs } from '../engine'
import { nodeCatalog } from '../nodeTypes'
import { useBlocks, useImageChoice, type BodyProps } from './context'
import { Compare } from './Compare'
import { PromptEditor } from './PromptEditor'
import './blocks.css'

type BlockLayout = {
  width: number
  icon: LucideIcon
  body?: ComponentType<BodyProps>
}
const layouts: Record<Kind, BlockLayout> = {
  image: { width: 240, icon: ImageIcon, body: ImageInput },
  prompt: { width: 280, icon: Text, body: PromptEditor },
  generate: { width: 340, icon: Sparkles, body: Generator },
  assistant: { width: 300, icon: Bot, body: TextProcessor },
  analyze: { width: 300, icon: ScanEye, body: TextProcessor },
  merge: { width: 300, icon: GitMerge, body: TextProcessor },
  compare: { width: 420, icon: Columns2, body: Compare },
  upscale: { width: 280, icon: Scaling, body: Upscaler },
  output: { width: 280, icon: Download, body: Output },
  note: { width: 240, icon: NotebookPen, body: Note },
  group: { width: 300, icon: Frame },
}

const phaseLabel: Record<Phase, string> = {
  waiting: '대기',
  running: '실행 중',
  choosing: '선택 대기',
  success: '완료',
  failed: '실패',
  stopped: '중지',
}

export function BlockView({ id, data: nodeData, selected, isConnectable }: NodeProps<Block>) {
  const { graph, patch, inspect, phase, assets } = useBlocks()
  const data = graph.nodes.find((n) => n.id === id)?.data ?? nodeData
  const [renaming, setRenaming] = useState(false)
  const { title, input, output } = nodeCatalog[data.kind]
  const { icon: Icon, width, body: Body } = layouts[data.kind]
  const state = phase[id]
  const label = data.title || title
  const group = data.kind === 'group'
  const fold = data.collapsed ? '노드 펼치기' : '노드 접기'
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
            aria-label="노드 이름"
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
            title={label + ' · 더블클릭하여 이름 바꾸기'}
            onDoubleClick={(e) => {
              e.stopPropagation()
              setRenaming(true)
            }}
          >
            {label}
          </strong>
        )}
        {!renaming && (state || data.stale) && (
          <span className={'nl-phase nl-' + state}>
            {data.stale && (!state || state === 'success') ? '재실행 필요' : phaseLabel[state]}
          </span>
        )}
        <button
          className="nodrag"
          title="상세 설정"
          aria-label={label + ' 상세 설정'}
          onClick={() => inspect(id)}
        >
          <SlidersHorizontal size={15} />
        </button>
        {!group && (
          <button
            className="nodrag"
            title={fold}
            aria-label={fold}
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
              복원한 입력 1장 고정
              <button onClick={() => patch(id, { pinnedInput: undefined })} aria-label="입력 고정 해제">
                해제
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
  const { assets, patch, library, upload } = useBlocks()
  const file = useRef<HTMLInputElement>(null)
  const asset = assets[data.assetId ?? '']
  const add = () => file.current?.click()
  return (
    <>
      <input
        type="file"
        aria-label="이미지 업로드"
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
          <b>이미지 추가</b>
          <span>클릭하거나 파일을 드롭하세요</span>
        </button>
      )}
      <div className="nl-row nl-image-tools nodrag">
        {asset ? (
          <>
            <input
              list={'nl-roles-' + id}
              value={data.role ?? ''}
              aria-label="이미지 역할"
              placeholder="역할 지정"
              onChange={(e) => patch(id, { role: e.target.value })}
            />
            <datalist id={'nl-roles-' + id}>
              {['인물', '의상', '배경', '포즈', '화풍', '구도', '사물'].map((role) => (
                <option key={role}>{role}</option>
              ))}
            </datalist>
            <span className="nl-spacer" />
            <button onClick={add} title="이미지 교체" aria-label="이미지 교체">
              <Upload size={15} />
            </button>
          </>
        ) : null}
        <button title="라이브러리에서 선택" aria-label="라이브러리에서 선택" onClick={() => library(id)}>
          <FolderOpen size={16} />
          {!asset && '라이브러리에서 선택'}
        </button>
      </div>
    </>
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
      {(sample || asset.sample) && <span className="nl-sample">예시</span>}
      <span className="nl-dim">
        {asset.width} × {asset.height}
      </span>
      <div className="nl-over nodrag">
        <button
          disabled={busy}
          onClick={() => studio(asset.id)}
          title="Result Studio에서 보기"
          aria-label="Result Studio에서 보기"
        >
          <Images size={15} />
        </button>
        {extractFrom && (
          <button
            onClick={() => extract(asset.id, extractFrom)}
            title="Image 노드로 꺼내기"
            aria-label="Image 노드로 꺼내기"
          >
            <SquareArrowOutUpRight size={15} />
          </button>
        )}
        <button onClick={() => preview(asset.id)} title="전체 화면" aria-label="전체 화면">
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
                    title={assets[key].name + ' · 캔버스로 끌어 꺼내기'}
                    aria-label={'시안 ' + (i + 1)}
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
          <button className="nl-extract" title="Image 노드로 꺼내기" onClick={() => extract(current.id, id)}>
            <SquareArrowOutUpRight size={14} />
            꺼내기
          </button>
        </div>
      )}
    </>
  )
}

function Action({ id, data, selected }: BodyProps & { selected?: string }) {
  const { phase, busy, run, resume } = useBlocks()
  const labels: Partial<Record<Kind, string>> = {
    generate: '이미지 생성',
    assistant: '작성하기',
    analyze: '이미지 분석',
    merge: '텍스트 합치기',
    upscale: '확대하기',
  }
  const label = labels[data.kind] ?? '실행'
  const running = phase[id] === 'running'
  const Icon = running ? LoaderCircle : data.kind === 'generate' ? Sparkles : Play
  const chosen = selected ?? data.batch?.[0]
  if (phase[id] === 'choosing')
    return (
      <button className="nl-action nodrag" disabled={!chosen} onClick={() => chosen && resume(chosen)}>
        선택한 이미지로 계속 <ArrowRight size={16} />
      </button>
    )
  return (
    <div className="nl-row nl-actions nodrag">
      <button className="nl-action" disabled={busy} onClick={() => run(id, data.sample && !data.partial)}>
        <Icon size={16} className={running ? 'nl-spinner' : ''} />
        {running ? '실행 중…' : label}
      </button>
      {(data.signature || data.sample || data.partial) && data.kind !== 'merge' && (
        <button
          className="nl-again"
          disabled={busy}
          title="같은 설정으로 다시 생성"
          aria-label="다시 생성"
          onClick={() => run(id, true)}
        >
          <RefreshCw size={15} />
        </button>
      )}
    </div>
  )
}

function Model({ id, data }: BodyProps) {
  const { patch, status } = useBlocks()
  if (data.kind === 'generate') {
    const models = new Map([
      ['gpt-image-2.6-flare', 'GPT Image · Flare'],
      ['gpt-image-2.6-sunburst', 'GPT Image · Sunburst'],
    ])
    for (const model of [status.imageModel, data.model])
      if (model && !models.has(model)) models.set(model, model)
    return (
      <label className="nl-field nl-model" title="이미지 모델">
        <Box size={14} />
        <select
          aria-label="이미지 모델"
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
    <label className="nl-field nl-model" title="텍스트 모델">
      <Box size={14} />
      <input aria-label="텍스트 모델" readOnly value={data.model ?? status.textModel} />
    </label>
  )
}

function Generator({ id, data }: BodyProps) {
  const { patch } = useBlocks()
  const choice = useImageChoice(id, data)
  return (
    <>
      <Results id={id} data={data} {...choice} />
      <PromptEditor id={id} data={data} />
      <div className="nl-row nodrag">
        <Model id={id} data={data} />
        <label
          className="nl-field"
          title={data.ratio === '2:3' ? '1024 × 1536' : data.ratio === '3:2' ? '1536 × 1024' : '1024 × 1024'}
        >
          <Frame size={14} />
          <select
            aria-label="화면 비율"
            value={data.ratio ?? '1:1'}
            onChange={(e) => patch(id, { ratio: e.target.value })}
          >
            <option value="1:1">1:1</option>
            <option value="2:3">2:3</option>
            <option value="3:2">3:2</option>
          </select>
          <ChevronDown size={13} />
        </label>
        <label className="nl-field" title="생성 수">
          <Images size={14} />
          <select
            aria-label="생성 수"
            value={data.count ?? 1}
            onChange={(e) => patch(id, { count: Number(e.target.value) })}
          >
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((count) => (
              <option key={count} value={count}>
                {count}장
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </label>
      </div>
      <div className="nl-row nodrag">
        <label className="nl-field nl-quality" title="이미지 품질">
          <WandSparkles size={14} />
          <select
            aria-label="품질"
            value={data.quality ?? 'medium'}
            onChange={(e) => patch(id, { quality: e.target.value })}
          >
            <option value="low">낮음</option>
            <option value="medium">보통</option>
            <option value="high">높음</option>
          </select>
          <ChevronDown size={13} />
        </label>
        <div className="nl-segments" role="group" aria-label="결과 전달 방식">
          {(
            [
              ['auto', 'Auto', '첫 번째 이미지 전달'],
              ['select', 'Select', '선택한 이미지로 계속'],
              ['all', 'All', '각 이미지를 개별 전달'],
            ] as const
          ).map(([mode, label, help]) => (
            <button
              key={mode}
              title={help}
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
  const { patch, inspect } = useBlocks()
  const merge = data.kind === 'merge'
  const hint = merge
    ? '추가할 문장을 입력하세요.'
    : data.kind === 'analyze'
      ? '이미지에서 어떤 특징을 찾을까요?'
      : '문장 작성이나 번역을 요청하세요.'
  return (
    <>
      <textarea
        className="nl-text nodrag nopan nowheel"
        aria-label="작업 지시"
        placeholder={hint}
        value={data.text ?? ''}
        onChange={(e) => patch(id, { text: e.target.value })}
      />
      {data.resultText && <div className="nl-text nl-result nodrag nowheel">{data.resultText}</div>}
      <div className="nl-row nodrag">
        {merge ? (
          <button onClick={() => inspect(id)}>
            <Layers size={15} />
            입력 순서 변경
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
          확대할 이미지를 연결하세요.
        </div>
      )}
      <small className="nl-caption">Mac에서 원본을 유지하고 2배로 확대합니다.</small>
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
        저장할 이미지를 연결하세요.
      </div>
    )
  return (
    <>
      <Preview asset={asset} />
      {options.length > 1 && (
        <select
          className="nl-field nodrag"
          aria-label="내려받을 이미지"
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
        원본 다운로드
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
      aria-label="메모"
      placeholder="메모를 남기세요."
      onChange={(e) => patch(id, { text: e.target.value })}
    />
  )
}
