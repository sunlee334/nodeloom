import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { capturesInputGraph } from '../../shared/graph/engine.ts'
import type { CanvasVersion, HistoryIndex, Recipe } from '../../shared/history.ts'
import { kinds, preservationKeys, productCategoryKeys, type Job, type Reply } from '../../shared/model.ts'
import { id, Problem } from '../jobs.ts'

const point = z.object({ x: z.number(), y: z.number() })
export const gptChoice = z.object({ model: id.optional(), effort: id.optional() })
const graphFields = z.object({
  nodes: z.array(z.looseObject({
    id, position: point, parentId: id.optional(),
    data: z.looseObject({
      kind: z.enum(kinds), title: z.string(), text: z.string().optional(),
      guidance: z.object({ facePriority: z.boolean(), naturalPhoto: z.boolean() }).optional(),
      campaign: z.boolean().optional(), preserve: z.partialRecord(z.enum(preservationKeys), z.boolean()).optional(),
      character: z.enum(['create', 'change', 'guide', 'reference', 'scene']).optional(),
      adAnalysis: z.enum(['product', 'shots']).optional(),
      shotProductId: id.optional(),
      product: z.object({
        assetId: id, details: z.string().max(4096),
        category: z.object({ key: z.enum(productCategoryKeys), language: z.enum(['ko', 'en']) }).optional(),
      }).optional(),
      optimizeReferences:z.boolean().optional(),gpt: gptChoice.optional(), effort: id.optional(), literalMentions: z.array(z.string()).optional(),
      assetId: id.optional(), selected: id.optional(), batch: z.array(id).optional(), history: z.array(id).optional(),
      resultText: z.string().optional(), mode: z.enum(['auto', 'select', 'all']).optional(),
      partial: z.object({ signature: z.string(), outputs: z.array(z.array(z.string())) }).optional(),
    }),
  })),
  edges: z.array(z.looseObject({ id, source: id, target: id })),
})
const graph = graphFields.refine(validLinks)
export const template = graph.safeExtend({ id, name: z.string() })
export const canvas = template.safeExtend({
  project: z.string(), viewport: point.extend({ zoom: z.number().positive() }).optional(), versionId: id.optional(),
})

function validLinks({ nodes, edges }: z.infer<typeof graphFields>) {
  const byId = new Map(
    nodes.map(({ id, data }) => [id, { kind: data.kind, incoming: 0, next: [] as string[] }]),
  )
  if (byId.size !== nodes.length || new Set(edges.map((edge) => edge.id)).size !== edges.length)
    return false
  for (const { parentId, data } of nodes) {
    if (parentId && (data.kind === 'group' || byId.get(parentId)?.kind !== 'group')) return false
  }
  for (const { source, target } of edges) {
    const from = byId.get(source)
    const to = byId.get(target)
    if (!from || !to) return false
    from.next.push(target)
    to.incoming++
  }
  const ready = [...byId.values()].filter((node) => !node.incoming)
  for (const node of ready) {
    for (const id of node.next) {
      const child = byId.get(id)!
      if (--child.incoming === 0) ready.push(child)
    }
  }
  return ready.length === nodes.length
}

export const versionInput = z.object({
  id, name: z.string().trim().min(1).max(512), canvas, parentId: id.optional(),
})
const runSnapshot = z.object({
  project: z.string(), canvasName: z.string(), graph,
  lane: z.object({ node: id, asset: id }).optional(),
})
type Snapshot = z.infer<typeof runSnapshot>

export function readSnapshot(job: Job, input: unknown) {
  if (input === undefined) return null
  const snapshot = runSnapshot.parse(input)
  const { graph: { nodes }, lane } = snapshot
  const target = nodes.find(node => node.id === job.node)?.data
  if (target?.kind !== job.kind || !capturesInputGraph(target))
    throw new Problem(400, '생성 경로와 요청한 작업이 일치하지 않습니다.')
  if (lane) {
    const source = nodes.find(node => node.id === lane.node && node.id !== job.node)?.data
    if ((source?.kind !== 'generate' && source?.kind !== 'upscale')
        || !source.batch?.includes(lane.asset) || !job.images.includes(lane.asset))
      throw new Problem(400, '생성 경로에 선택한 입력 이미지가 없습니다.')
  }
  return snapshot
}

export function historyStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS job_snapshots (
      job TEXT PRIMARY KEY REFERENCES jobs(id), project TEXT NOT NULL, canvasName TEXT NOT NULL, snapshot TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS canvas_versions (
      id TEXT PRIMARY KEY, metadata TEXT NOT NULL, canvas TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS asset_job ON assets(json_extract(metadata, '$.jobId'));
  `)

  function previous(job: Job, snapshot: Snapshot | null) {
    const prior = db.prepare(`SELECT j.request, j.reply, j.error, j.status, s.snapshot
      FROM jobs j LEFT JOIN job_snapshots s ON s.job = j.id WHERE j.id = ?`).get(job.id)
    if (prior && (!isDeepStrictEqual(JSON.parse(String(prior.request)), job)
      || !isDeepStrictEqual(JSON.parse(String(prior.snapshot)), snapshot)))
      throw new Problem(409, '이미 사용한 작업 ID입니다.')
    return prior
  }

  function reserve(job: Job, prices: Record<string, number> | null, snapshot: Snapshot | null) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('INSERT INTO jobs(id, created, canvas, node, request, rates) VALUES (?, ?, ?, ?, ?, ?)')
        .run(job.id, Date.now(), job.canvas, job.node, JSON.stringify(job), JSON.stringify(prices))
      if (snapshot) db.prepare('INSERT INTO job_snapshots(job, project, canvasName, snapshot) VALUES (?, ?, ?, ?)')
        .run(job.id, snapshot.project, snapshot.canvasName, JSON.stringify(snapshot))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function list(): HistoryIndex {
    const rows = db.prepare(`SELECT j.created, j.cost, j.request, j.reply, s.project, s.canvasName
      FROM jobs j LEFT JOIN job_snapshots s ON s.job = j.id
      WHERE json_extract(j.request, '$.kind') IN ('generate', 'upscale')
      ORDER BY j.created DESC, j.rowid DESC`).iterate()
    const partial = db.prepare("SELECT id FROM assets WHERE json_extract(metadata, '$.jobId') = ? ORDER BY rowid")
    const recipes: Recipe[] = []
    for (const row of rows) {
      const job: Job = JSON.parse(String(row.request))
      const reply: Reply | null = JSON.parse(String(row.reply))
      const outputs = reply?.assets.map(asset => asset.id) ?? partial.all(job.id).map(asset => String(asset.id))
      if (!outputs.length) continue
      const hasGraph = row.project !== null
      recipes.push({
        job, outputs, created: Number(row.created), cost: row.cost === null ? null : Number(row.cost), hasGraph,
        ...(hasGraph && { project: String(row.project), canvasName: String(row.canvasName) }),
      })
    }
    const versions = db.prepare('SELECT metadata FROM canvas_versions ORDER BY rowid DESC').all()
      .map(row => JSON.parse(String(row.metadata)))
    return { recipes, versions }
  }

  function saveVersion(input: z.infer<typeof versionInput>): CanvasVersion {
    const { id, name, canvas, parentId = canvas.versionId } = input
    if (id === parentId || (canvas.versionId && parentId !== canvas.versionId))
      throw new Problem(400, '분기한 버전을 확인하세요.')
    const prior = db.prepare('SELECT metadata, canvas FROM canvas_versions WHERE id = ?').get(id)
    if (prior) {
      const version: CanvasVersion = JSON.parse(String(prior.metadata))
      if (version.name !== name || version.parentId !== parentId || !isDeepStrictEqual(JSON.parse(String(prior.canvas)), canvas))
        throw new Problem(409, '이미 사용한 버전 ID입니다.')
      return version
    }
    if (parentId && !db.prepare('SELECT 1 FROM canvas_versions WHERE id = ?').get(parentId))
      throw new Problem(404, '분기한 버전을 찾지 못했습니다.')
    const preview = canvas.nodes.findLast(({ data }) => data.selected || data.batch?.length)?.data
    const version = {
      id, name, created: Date.now(), canvasId: canvas.id, canvasName: canvas.name, project: canvas.project,
      nodeCount: canvas.nodes.length, edgeCount: canvas.edges.length, parentId,
      preview: preview?.selected ?? preview?.batch?.[0] ?? canvas.nodes.find(node => node.data.assetId)?.data.assetId,
    }
    db.prepare('INSERT INTO canvas_versions(id, metadata, canvas) VALUES (?, ?, ?)')
      .run(id, JSON.stringify(version), JSON.stringify(canvas))
    return version
  }

  return {
    previous, reserve, list, saveVersion,
    recipe(jobId: string) {
      const row = db.prepare('SELECT snapshot FROM job_snapshots WHERE job = ?').get(id.parse(jobId))
      if (!row) throw new Problem(404, '저장된 생성 경로가 없습니다.')
      return String(row.snapshot)
    },
    version(versionId: string) {
      const row = db.prepare('SELECT canvas FROM canvas_versions WHERE id = ?').get(id.parse(versionId))
      if (!row) throw new Problem(404, '저장된 버전을 찾지 못했습니다.')
      return String(row.canvas)
    },
  }
}
