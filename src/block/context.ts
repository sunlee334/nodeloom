import { createContext, useContext, useState } from 'react'
import type { Asset, Block, Data, Graph, Phase, Status } from '../model'

export type BodyProps = Pick<Block, 'id' | 'data'>

type Controls = {
  graph: Graph
  assets: Record<string, Asset>
  phase: Record<string, Phase>
  status: Status
  patch: (id: string, change: Partial<Data>) => void
  run: (id: string, force?: boolean) => void
  link: (source: string, target: string) => void
  inspect: (id: string) => void
  library: (id: string) => void
  upload: (id: string, file: File) => void
  preview: (assetId: string) => void
  extract: (assetId: string, nodeId: string) => void
  extractPrompt: (id: string) => void
  inputs: (graph: Graph, id: string) => { images: string[]; text: string }
  resume: (assetId: string) => void
  busy: boolean
}

export const BlockContext = createContext<Controls | null>(null)

export function useBlocks() {
  const controls = useContext(BlockContext)
  if (!controls) throw new Error('BlockContext를 찾을 수 없습니다.')
  return controls
}

export function useImageChoice(id: string, data: Data) {
  const { phase, patch } = useBlocks()
  const state = phase[id]
  const [draft, setDraft] = useState<{ data: Data; state?: Phase; asset: string }>()
  const selected = draft?.data === data && draft.state === state ? draft.asset : data.selected
  function pick(asset: string) {
    if (state === 'choosing' || (data.mode === 'select' && !data.selected)) setDraft({ data, state, asset })
    else patch(id, { selected: asset })
  }
  return { selected, pick }
}
