import type { Node, Edge, Viewport } from '@xyflow/react'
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
export type Mode = 'auto' | 'select' | 'all'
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
export type Data = {
  kind: Kind
  title: string
  text?: string
  role?: string
  assetId?: string
  model?: string
  count?: number
  ratio?: string
  quality?: string
  mode?: Mode
  collapsed?: boolean
  sample?: boolean
  // history is newest batch first; batch is most recent run. selected is an asset id
  history?: string[]
  batch?: string[]
  selected?: string
  resultText?: string
  signature?: string
  partial?: { signature: string; outputs: string[][] }
  stale?: boolean
}
export type Block = Node<Data, 'block'>
export type Graph = { nodes: Block[]; edges: Edge[] }
export type Canvas = Graph & { id: string; name: string; project: string; viewport?: Viewport }
export type Template = Graph & { id: string; name: string }
export type Workspace = { canvases: Canvas[]; active: string; templates: Template[] }
export type Job = {
  id: string
  canvas: string
  node: string
  kind: 'generate' | 'assistant' | 'analyze' | 'upscale'
  prompt: string
  images: string[]
  model?: string
  count?: number
  ratio?: string
  quality?: string
}
export type Reply = { assets: Asset[]; text?: string; cost?: number }
export type Status = {
  key: boolean
  month: number
  costs: Record<string, number>
  imageModel: string
  textModel: string
}
export type Scope = 'node' | 'until' | 'from' | 'selected' | 'all'
export type Phase = 'waiting' | 'running' | 'choosing' | 'success' | 'failed' | 'stopped'
