import { createContext, useContext, useState } from 'react'
import type { Asset, Block, Data, GPTDefaults, Graph, Phase, Status } from '../../../shared/model'
import { t } from '../../../shared/i18n'

export type BodyProps = Pick<Block, 'id' | 'data'>

type Controls = {
  graph: Graph
  nodesById: ReadonlyMap<string, Block>
  assets: Record<string, Asset>
  phase: Record<string, Phase>
  status: Status
  defaults?: GPTDefaults
  patch: (id: string, change: Partial<Data>) => void
  previewChoice: (id: string, asset: string) => void
  run: (id: string, force?: boolean) => void
  link: (source: string, target: string) => void
  inspect: (id: string) => void
  library: (id: string) => void
  upload: (id: string, file: File) => void
  preview: (assetId: string) => void
  studio: (assetId: string) => void
  extract: (assetId: string, nodeId: string) => void
  reviewTraits: (id: string) => void
  characterSheet: (id: string) => void
  extractPrompt: (id: string) => void
  resume: (nodeId: string, assetId: string) => void
  busy: boolean
}

export const BlockContext = createContext<Controls | null>(null)

export function guideResult(data: Data, phase?: Phase) {
  if (data.kind !== 'generate' || data.character !== 'guide' || data.stale || data.partial) return
  if (phase && phase !== 'success') return
  if (data.selected && data.batch?.includes(data.selected)) return data.selected
}

export function useBlocks() {
  const controls = useContext(BlockContext)
  if (!controls) throw new Error(t('BlockContext를 찾을 수 없습니다.', 'BlockContext is missing.'))
  return controls
}

export function useImageChoice(id: string, data: Data) {
  const { nodesById, phase, patch, previewChoice } = useBlocks()
  const state = phase[id]
  const history = (state === 'choosing' ? data.batch : data.history) ?? data.batch ?? []
  const selecting = data.kind === 'generate' && data.mode === 'select' && !data.selected
  const [draft, setDraft] = useState<{ data: Data; state?: Phase; asset: string }>()
  let selected = draft?.data === data && draft.state === state ? draft.asset : data.selected
  if (selecting) {
    const preview = nodesById.get(id)?.previewAssetId
    if (preview && history.includes(preview)) selected = preview
  }
  function pick(asset: string) {
    if (selecting) previewChoice(id, asset)
    else if (state === 'choosing') setDraft({ data, state, asset })
    else patch(id, { selected: asset })
  }
  return { selected, pick, history }
}
