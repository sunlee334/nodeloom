import { t } from './i18n'
import { serverMessage } from './serverMessage'
import type { HistoryIndex, CanvasVersion, RunJob, RunSnapshot, VersionInput } from '../shared/history'
import type { Asset, Canvas, Status, Workspace, Reply, Template } from '../shared/model'
import { kinds } from '../shared/model'
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/' + path, init)
  const data = await response.json().catch(() => {
    if (response.ok) throw new Error(t('로컬 서버 응답을 읽을 수 없습니다.', 'Could not read the local server response.'))
  })
  if (!response.ok)
    throw new Error(data?.error ? serverMessage(data.error) : t('로컬 서버에 연결할 수 없습니다.', 'Could not reach the local server.') + ' (' + response.status + ')')
  return data
}
const json = (method: string, data: unknown, headers?: Record<string, string>) => ({
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(data),
})
function hasGraph(graph: Template) {
  return (
    typeof graph?.id === 'string' && typeof graph.name === 'string' &&
    Array.isArray(graph.nodes) && graph.nodes.every((n) =>
      typeof n?.id === 'string' && Number.isFinite(n.position?.x) && Number.isFinite(n.position?.y) &&
      kinds.includes(n.data?.kind) && typeof n.data.title === 'string'
    ) &&
    Array.isArray(graph.edges) && graph.edges.every((e) =>
      typeof e?.id === 'string' && typeof e.source === 'string' && typeof e.target === 'string'
    )
  )
}
async function getWorkspace() {
  const w = await request<Workspace | null>('workspace')
  if (w === null) return null
  if (
    !Array.isArray(w?.canvases) || !w.canvases.every((c) => hasGraph(c) && typeof c.project === 'string') ||
    !w.canvases.some((c) => c.id === w.active) ||
    !Array.isArray(w.templates) || !w.templates.every(hasGraph)
  ) throw new Error(t('저장된 작업공간의 형식을 확인할 수 없습니다.', 'The saved workspace format is invalid.'))
  return w
}
export type Usage = {
  id: string
  created: number
  model: string
  effort?: string
  prompt: string
  images: string[]
  cost: number | null
  usage: unknown
  assets: string[]
}
export const api = {
  history: () => request<HistoryIndex>('history'),
  recipe: (id: string) => request<RunSnapshot>('recipes/' + encodeURIComponent(id)),
  saveVersion: (input: VersionInput) => request<CanvasVersion>('versions', json('POST', input)),
  version: (id: string) => request<Canvas>('versions/' + encodeURIComponent(id)),
  get: getWorkspace,
  create: (w: Workspace) => request('workspace', json('PUT', w, { 'If-None-Match': '*' })),
  save: (w: Workspace) => request('workspace', json('PUT', w)),
  list: () => request<Asset[]>('assets'),
  status: () => request<Status>('status'),
  usage: (canvas: string, node: string) => request<Usage[]>('usage?' + new URLSearchParams({ canvas, node })),
  job: (job: RunJob, signal: AbortSignal) =>
    request<Reply>('job', { ...json('POST', job), signal }),
  edit: (id: string, change: Partial<Asset>) => request<Asset>('assets/' + id, json('PATCH', change)),
  upload: (file: File, sample = false) => {
    const body = new FormData()
    body.append('file', file)
    if (sample) body.append('sample', 'true')
    return request<Asset>('assets', { method: 'POST', body })
  },
}
export const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
export const usd = (n?: number | null) =>
  n == null ? t('확인 불가', 'Unknown') : '$' + n.toFixed(n > 0 && n < 0.01 ? 5 : 2)
export const uid = () => crypto.randomUUID()
export const byId = (assets: Asset[]): Record<string, Asset> =>
  Object.fromEntries(assets.map((a) => [a.id, a]))
export function download(id: string) {
  const a = document.createElement('a')
  a.href = '/api/assets/' + id + '/download'
  a.download = ''
  a.click()
}
