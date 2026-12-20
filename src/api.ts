import { t } from '../shared/i18n'
import { serverMessage } from './serverMessage'
import type { HistoryIndex, CanvasVersion, RunJob, RunSnapshot, VersionInput } from '../shared/history'
import type { Asset, Canvas, CharacterPhoto, Status, Workspace, Reply, Template } from '../shared/model'
import type { RunFeed } from '../shared/runtime'
import type { RunOptions, estimate } from '../shared/graph/engine'
import { kinds } from '../shared/model'
let revision: string | null = null
let queued = false
let previous = false
const writer = crypto.randomUUID()
let sequence = 0
function observe(response: Response) {
  revision = response.headers.get('X-Workspace-Revision')
}
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
async function request<T>(
  path: string,
  init?: RequestInit,
  onSuccess?: (response: Response) => void,
): Promise<T> {
  const response = await fetch('/api/' + path, init)
  const data = await response.json().catch(() => {
    if (response.ok)
      throw new Error(t('로컬 서버 응답을 읽을 수 없습니다.', 'Could not read the local server response.'))
  })
  if (!response.ok)
    throw new ApiError(
      response.status,
      data?.error
        ? serverMessage(data.error)
        : t('로컬 서버에 연결할 수 없습니다.', 'Could not reach the local server.') +
            ' (' +
            response.status +
            ')',
    )
  onSuccess?.(response)
  return data
}
const json = (method: string, data: unknown, headers?: Record<string, string>) => ({
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(data),
})
function hasGraph(graph: Template) {
  return (
    typeof graph?.id === 'string' &&
    typeof graph.name === 'string' &&
    Array.isArray(graph.nodes) &&
    graph.nodes.every(
      (n) =>
        typeof n?.id === 'string' &&
        Number.isFinite(n.position?.x) &&
        Number.isFinite(n.position?.y) &&
        kinds.includes(n.data?.kind) &&
        typeof n.data.title === 'string',
    ) &&
    Array.isArray(graph.edges) &&
    graph.edges.every(
      (e) => typeof e?.id === 'string' && typeof e.source === 'string' && typeof e.target === 'string',
    )
  )
}
async function getWorkspace(backup = false) {
  const w = await request<Workspace | null>(
    backup ? 'workspace/previous' : 'workspace',
    undefined,
    (response) => {
      if (backup) return
      observe(response)
      queued = response.headers.get('X-Execution-Mode') !== 'direct' && revision !== null
      previous = response.headers.has('X-Previous-Workspace')
    },
  )
  if (w === null) return null
  if (
    !Array.isArray(w?.canvases) ||
    !w.canvases.every((c) => hasGraph(c) && typeof c.project === 'string') ||
    !w.canvases.some((c) => c.id === w.active) ||
    !Array.isArray(w.templates) ||
    !w.templates.every(hasGraph) ||
    (w.brands !== undefined &&
      (!Array.isArray(w.brands) ||
        !w.brands.every(
          (b) => typeof b?.id === 'string' && typeof b.name === 'string' && typeof b.style === 'string',
        ))) ||
    (w.profiles !== undefined &&
      (!Array.isArray(w.profiles) ||
        !w.profiles.every(
          (p) =>
            typeof p?.id === 'string' &&
            typeof p.name === 'string' &&
            typeof p.appearance === 'string' &&
            Array.isArray(p.assetIds) &&
            p.assetIds.every((id) => typeof id === 'string'),
        )))
  )
    throw new Error(
      t('저장된 작업공간의 형식을 확인할 수 없습니다.', 'The saved workspace format is invalid.'),
    )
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
  text?: string
}
export const api = {
  history: () => request<HistoryIndex>('history'),
  recipe: (id: string) => request<RunSnapshot>('recipes/' + encodeURIComponent(id)),
  saveVersion: (input: VersionInput) => request<CanvasVersion>('versions', json('POST', input)),
  version: (id: string) => request<Canvas>('versions/' + encodeURIComponent(id)),
  get: () => getWorkspace(),
  previous: () => getWorkspace(true),
  hasPrevious: () => previous,
  runtime: () => queued,
  resolve: (ids: string[]) => request<Asset[]>('assets/resolve', json('POST', { ids })),
  plan: (canvas: Canvas, source: Canvas, defaults: Workspace['gpt'], options: RunOptions) => {
    const effective = canvas.nodes.flatMap(({ id, data }, index) => {
      const original = source.nodes[index].data
      return original.model === data.model && original.effort === data.effort
        ? []
        : [{ id, model: data.model, effort: data.effort }]
    })
    return request<{ id: string; count: ReturnType<typeof estimate> }>(
      'plans',
      json('POST', { source, effective, defaults, options }),
    )
  },
  enqueue: (id: string, plan: string) => request<{ id: string }>('runs', json('POST', { id, plan })),
  runs: (after: number) => request<RunFeed>('runs?after=' + after),
  action: (run: string, action: 'choose' | 'cancel' | 'retry', data: object) =>
    request('runs/' + encodeURIComponent(run) + '/' + action, json('POST', data)),
  create: (w: Workspace) => request('workspace', json('PUT', w, { 'If-None-Match': '*' }), observe),
  save: (w: Workspace) =>
    request(
      'workspace',
      json(
        'PUT',
        revision ? { ...w, cursor: undefined } : w,
        revision
          ? {
              'X-Workspace-Revision': revision,
              'X-Workspace-Cursor': String(w.cursor ?? 0),
              'X-Workspace-Writer': writer,
              'X-Workspace-Sequence': String(++sequence),
            }
          : undefined,
      ),
      observe,
    ),
  list: () => request<Asset[]>('assets'),
  characterPhotos: (ids: string[], signal: AbortSignal) =>
    request<CharacterPhoto[]>('assets/character', { ...json('POST', { ids }), signal }),
  status: () => request<Status>('status'),
  usage: (canvas: string, node: string) => request<Usage[]>('usage?' + new URLSearchParams({ canvas, node })),
  job: (job: RunJob, signal: AbortSignal) => request<Reply>('job', { ...json('POST', job), signal }),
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
