import type { Node, Edge, Viewport } from '@xyflow/react'
import type { Language } from './i18n'
export const kinds = [
  'image',
  'prompt',
  'generate',
  'assistant',
  'analyze',
  'merge',
  'compare',
  'upscale',
  'output',
  'note',
  'group',
] as const
export type Kind = (typeof kinds)[number]
export type GPTModel = {
  id: string
  label: string
  efforts: string[]
  defaultEffort: string
  isDefault: boolean
  vision: boolean
}
export type GPTChoice = { model?: string; effort?: string }
export type GPTDefaults = { image?: GPTChoice; text?: GPTChoice }
export type Asset = {
  id: string
  name: string
  width: number
  height: number
  url: string
  thumb: string
  favorite: boolean
  tags: string[]
  folder: string
  created: number
  prompt?: string
  model?: string
  cost?: number
  sample?: boolean
  settings?: { ratio: string; quality: string; count: number }
}
export type CharacterPhoto = Pick<Asset, 'id' | 'width' | 'height'> & { hash: string }
export const preservationKeys = ['identity', 'shape', 'color', 'label'] as const
export type Preservation = (typeof preservationKeys)[number]
export const productCategoryKeys = ['beauty', 'fashion', 'food', 'electronics'] as const
export type ProductCategory = (typeof productCategoryKeys)[number]
export type Data = {
  kind: Kind
  gpt?: GPTChoice
  effort?: string
  title: string
  text?: string
  literalMentions?: string[]
  role?: string
  campaign?: boolean
  character?: 'create' | 'change' | 'guide' | 'reference' | 'scene'
  adAnalysis?: 'product' | 'shots'
  shotProductId?: string
  product?: { assetId: string; details: string; category?: { key: ProductCategory; language: Language } }
  preserve?: Partial<Record<Preservation, boolean>>
  omitLabel?: boolean
  guidance?: { facePriority: boolean; naturalPhoto: boolean }
  optimizeReferences?:boolean
  pinnedInput?: string
  assetId?: string
  model?: string
  count?: number
  ratio?: string
  quality?: string
  mode?: 'auto' | 'select' | 'all'
  collapsed?: boolean
  sample?: boolean
  history?: string[]
  batch?: string[]
  selected?: string
  resultText?: string
  signature?: string
  partial?: { signature: string; outputs: string[][] }
  stale?: boolean
}
export type Block = Node<Data, 'block'> & { previewAssetId?: string }
export type Graph = { nodes: Block[]; edges: Edge[] }
export type Canvas = Graph & {
  id: string
  name: string
  project: string
  viewport?: Viewport
  versionId?: string
}
export type Template = Graph & { id: string; name: string }
export type InfluencerProfile = { id: string; name: string; appearance: string; assetIds: string[] }
export type BrandPreset = { id: string; name: string; style: string }
export type Workspace = {
  cursor?: number
  canvases: Canvas[]
  active: string
  templates: Template[]
  profiles?: InfluencerProfile[]
  brands?: BrandPreset[]
  gpt?: GPTDefaults
}
export type Job = {
  id: string
  canvas: string
  node: string
  kind: 'generate' | 'assistant' | 'analyze' | 'upscale'
  prompt: string
  images: string[]
  optimizeReferences?:boolean
  model?: string
  effort?: string
  count?: number
  ratio?: string
  quality?: string
}
export type Reply = { assets: Asset[]; text?: string; cost?: number }
export type Status = {
  chatgpt?: { models: GPTModel[]; error?: string; connection?: 'docker' }
  key: boolean
  month: number
  costs: Record<string, number>
  imageModel: string
  textModel: string
}
export type Scope = 'node' | 'until' | 'from' | 'selected' | 'all'
export type Phase = 'waiting' | 'running' | 'choosing' | 'success' | 'failed' | 'stopped'
