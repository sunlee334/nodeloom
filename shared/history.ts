import type { Asset, Canvas, Graph, Job, Workspace } from './model.ts'

export type RunSnapshot = {
  project: string
  canvasName: string
  graph: Graph
  lane?: { node: string; asset: string }
}

export type RunJob = Job & { snapshot?: RunSnapshot }

export type Recipe = {
  job: Job
  outputs: string[]
  created: number
  cost: number | null
  hasGraph: boolean
  project?: string
  canvasName?: string
}

export type CanvasVersion = {
  id: string
  name: string
  created: number
  canvasId: string
  canvasName: string
  project: string
  nodeCount: number
  edgeCount: number
  preview?: string
  parentId?: string
}

export type HistoryIndex = { recipes: Recipe[]; versions: CanvasVersion[] }
export type VersionInput = { id: string; name: string; canvas: Canvas; parentId?: string }
export type RestoreRequest =
  | { kind: 'version'; canvas: Canvas; version: CanvasVersion }
  | {
      kind: 'settings' | 'path'
      recipe: Recipe
      assetId: string
      snapshot?: RunSnapshot
      destination: 'current' | 'new'
      latest: boolean
    }

export type StudioProps = {
  canvas: Canvas
  workspace: Workspace
  assets: Record<string, Asset>
  initialTab: 'results' | 'versions'
  initialAssetId?: string
  close: () => void
  restore: (request: RestoreRequest) => void
  extract: (asset: Asset) => void
  addAssets: (assets:Asset[])=>void
  update: (asset: Asset) => void
}
