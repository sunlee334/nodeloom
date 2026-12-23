import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import multer from 'multer'
import { z } from 'zod'
import type { CharacterPhoto, Graph, Reply, Status, Workspace } from '../shared/model.ts'
import { isAdReview, missingCampaignReferences } from '../shared/graph/campaign.ts'
import { imageInputs, repeatedImageInput } from '../shared/graph/engine.ts'
import { rates } from '../shared/price.ts'
import { documents } from './storage/documents.ts'
import { fitsWorkspace, outputBytes, workspaceLimit } from './storage/workspaceSize.ts'
import { installRuntime } from './runtime/routes.ts'
import { installReels } from './reels/routes.ts'
import type { ReelEngines } from './reels/engines.ts'
import { library } from './storage/assets.ts'
import { installCanvasFiles } from './storage/portableCanvas.ts'
import { canvas, gptChoice, historyStore, readSnapshot, template, versionInput } from './storage/history.ts'
import { execute, id, imageModel, parseJob, Problem, safeError, textModel } from './jobs.ts'
import type { Subscription } from './subscription.ts'

const workspace = z.object({
  active: z.string(),
  templates: z.array(template),
  profiles: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(128),
        appearance: z.string().max(2048),
        assetIds: z.array(id).min(1).max(15),
      }),
    )
    .optional(),
  brands: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(128),
        style: z.string().trim().min(1).max(2048),
      }),
    )
    .optional(),
  canvases: z.array(canvas),
  gpt: z.object({ image: gptChoice.optional(), text: gptChoice.optional() }).optional(),
})
const edits = z
  .object({
    name: z.string().trim().min(1).max(512),
    favorite: z.boolean(),
    tags: z.array(z.string().trim().max(128)).max(100),
    folder: z.string().max(256),
  })
  .partial()
const upload = multer({
  defParamCharset: 'utf8',
  limits: { fileSize: 32 * 1024 ** 2, files: 1, fields: 1, fieldSize: 16 },
}).single('file')
const planLimit = 32 * 1024 ** 2
// Two 256-character IDs and a 512-character name fit even with six-byte JSON escapes.
const versionMetadataLimit = 8 * 1024
const tooLarge = '작업 데이터는 16MB까지 보낼 수 있습니다. 캔버스 크기를 줄이세요.'

export function createApp(dataDir: string, subscription?: Subscription, reels?: ReelEngines) {
  const app = express()
  app.disable('x-powered-by')
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(resolve(dataDir, 'nodeloom.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, created INTEGER NOT NULL, canvas TEXT NOT NULL, node TEXT NOT NULL,
      request TEXT NOT NULL, rates TEXT, usage TEXT, cost REAL, reply TEXT, error TEXT, status INTEGER
    );
    CREATE INDEX IF NOT EXISTS node_usage ON jobs(canvas, node);
  `)
  const docs = documents(db)
  const assets = library(db, resolve(dataDir))
  const history = historyStore(db)
  let busy = false

  app.use((req, res, next) => {
    const host = req.headers.host
    if (!host || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i.test(host))
      throw new Problem(403, '로컬 주소로 접속하세요.')
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('X-Frame-Options', 'DENY')
    next()
  })
  app.use('/api', (req, res, next) => {
    const site = req.get('Sec-Fetch-Site')
    const origin = req.get('Origin')
    if (
      (origin && origin !== 'http://' + req.headers.host) ||
      (site && !['same-origin', 'none'].includes(site))
    )
      throw new Problem(403, '다른 사이트에서 보낸 요청은 허용되지 않습니다.')
    res.set('Cross-Origin-Resource-Policy', 'same-origin')
    res.set('Cache-Control', 'no-store')
    next()
  })
  const takeImport = installCanvasFiles(app, resolve(dataDir), assets, docs)
  if (subscription) app.post('/api/plans', express.json({ limit: planLimit }))
  const readDocument: RequestHandler = (req, res, next) => {
    const version = req.method === 'POST'
    if (!version && !req.get('X-Workspace-Revision')) return next()
    if (!req.get('Content-Encoding') && Number(req.get('Content-Length')) <= workspaceLimit) return next()
    const current = docs.get()
    if (!current && !version && !req.get('X-Canvas-Import')) return next()
    const outputLimit = current ? Math.max(workspaceLimit, outputBytes(current)) : workspaceLimit
    return express.json({
      limit: workspaceLimit + outputLimit + (version ? versionMetadataLimit : 0),
      verify(_req, _res, body) {
        res.locals.workspaceSize = { bytes: body.length, outputLimit }
      },
    })(req, res, next)
  }
  app.put('/api/workspace', readDocument)
  app.post('/api/versions', readDocument)
  app.use('/api', express.json({ limit: workspaceLimit }))
  installReels(app, db, resolve(dataDir), assets, reels)

  app.get('/api/workspace', (_req, res) => {
    const value = docs.get()
    if (!subscription && value?.cursor === 0) delete value.cursor
    if (docs.previous) res.set('X-Previous-Workspace', '1')
    res.set('X-Execution-Mode', subscription ? 'queue' : 'direct')
    res.set('X-Workspace-Revision', String(docs.revision())).json(value)
  })
  app.get('/api/workspace/previous', (_req, res) => {
    if (!docs.previous) throw new Problem(404, '이전 작업공간이 없습니다.')
    res.attachment('nodeloom-previous.json').type('json').send(docs.previous)
  })
  app.put('/api/workspace', async (req, res) => {
    workspace.parse(req.body)
    z.number().int().nonnegative().optional().parse(req.body.cursor)
    const size = res.locals.workspaceSize
    if (size && !fitsWorkspace(size.bytes, outputBytes(req.body), size.outputLimit))
      throw new Problem(413, tooLarge)
    const writer = req.get('X-Workspace-Writer')
    const sequence = req.get('X-Workspace-Sequence')
    const stamp =
      writer === undefined && sequence === undefined
        ? undefined
        : {
            writer: z.uuid().parse(writer),
            sequence: z.coerce.number().int().positive().parse(sequence),
          }
    const expected = req.get('X-Workspace-Revision')
    const value: Workspace = { ...req.body }
    const cursor = req.get('X-Workspace-Cursor')
    if (cursor !== undefined) {
      const position = z.string().regex(/^\d+$/).transform(Number).pipe(z.int()).parse(cursor)
      if (value.cursor !== undefined && value.cursor !== position)
        throw new Problem(409, '작업 기록을 다시 열어 주세요.')
      value.cursor = position
    }
    if (!subscription) value.cursor ??= 0
    const ticket = req.get('X-Canvas-Import')
    const staged = ticket ? takeImport(ticket) : undefined
    try {
      const { revision, assets: imported } = docs.save(
        value,
        req.get('If-None-Match') === '*',
        expected,
        staged ? undefined : stamp,
        staged,
      )
      runtime?.editing()
      res.set('X-Workspace-Revision', String(revision))
      res.json(imported ? { saved: true, assets: imported } : subscription ? { saved: true } : req.body)
    } finally {
      await staged?.release()
    }
  })
  app.get('/api/library', (req, res) => {
    const input = z
      .object({
        search: z.string().max(1024).default(''),
        filter: z.enum(['all', 'favorites', 'generated', 'samples']).default('all'),
        cursor: z.coerce.number().int().positive().optional(),
      })
      .parse(req.query)
    res.json(assets.page(input))
  })
  app.post('/api/assets/resolve', (req, res) => {
    res.json(assets.resolve(z.array(id).parse(req.body.ids)))
  })
  app.post('/api/assets/character', (req, res) => {
    const { ids } = z.object({ ids: z.array(id).min(1).max(16) }).parse(req.body)
    const photos: CharacterPhoto[] = ids.map((id) => {
      const { asset, hash } = assets.get(id)
      return { id, hash, width: asset.width, height: asset.height }
    })
    res.json(photos)
  })
  app.get('/api/assets', (_req, res) => res.json(assets.list()))
  app.post('/api/assets', upload, async (req, res) => {
    if (!req.file) throw new Problem(400, '이미지 파일을 선택하세요.')
    const info = req.body.sample === 'true' ? { sample: true } : {}
    res.json(await assets.save(req.file.buffer, req.file.originalname, info))
  })
  app.patch('/api/assets/:id', (req, res) => {
    res.json(assets.update(req.params.id, edits.parse(req.body)))
  })
  app.get('/api/assets/:id/download', (req, res) => {
    const { path, asset, format } = assets.get(req.params.id)
    res.download(path, asset.name.replace(/[\\/\x00-\x1f]/g, '_') + '.' + format)
  })
  app.get('/api/assets/:id/thumb', async (req, res) => {
    const { thumb } = assets.get(req.params.id)
    const file = req.query.size === 'small' ? await assets.preview(thumb) : thumb
    res.set('Cache-Control', 'private, max-age=86400, immutable').sendFile(file)
  })
  app.get('/api/assets/:id', (req, res) => res.sendFile(assets.get(req.params.id).path))

  let checking: ReturnType<Subscription['catalog']> | undefined
  app.get('/api/status', async (_req, res) => {
    if (subscription) {
      checking ??= subscription.catalog().finally(() => {
        checking = undefined
      })
      const chatgpt = await checking
      const name = (chatgpt.models.find((m) => m.isDefault) ?? chatgpt.models[0])?.id ?? ''
      res.json({
        chatgpt,
        key: false,
        imageModel: name,
        textModel: name,
        month: 0,
        costs: {},
      } satisfies Status)
      return
    }
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    const month = db.prepare('SELECT SUM(cost) AS total FROM jobs WHERE created >= ?').get(start)
    const costs = db
      .prepare('SELECT canvas, SUM(cost) AS total FROM jobs WHERE cost IS NOT NULL GROUP BY canvas')
      .all()
    res.json({
      key: Boolean(process.env.OPENAI_API_KEY?.trim()),
      imageModel,
      textModel,
      month: Number(month?.total ?? 0),
      costs: Object.fromEntries(costs.map((row) => [String(row.canvas), Number(row.total)])),
    } satisfies Status)
  })
  app.get('/api/usage', (req, res) => {
    const rows = db
      .prepare(
        `SELECT * FROM jobs WHERE canvas = ? AND node = ?
      AND (reply IS NOT NULL OR usage IS NOT NULL) ORDER BY rowid DESC`,
      )
      .all(id.parse(req.query.canvas), id.parse(req.query.node))
    res.json(
      rows.map((row) => {
        const reply: Reply | null = JSON.parse(String(row.reply))
        return {
          ...JSON.parse(String(row.request)),
          created: row.created,
          cost: row.cost,
          usage: JSON.parse(String(row.usage)),
          rates: JSON.parse(String(row.rates)),
          assets: reply?.assets.map((asset) => asset.id) ?? [],
          text: reply?.text,
        }
      }),
    )
  })

  app.get('/api/history', (_req, res) => res.json(history.list()))
  app.get('/api/recipes/:id', (req, res) => res.type('json').send(history.recipe(req.params.id)))
  app.get('/api/versions/:id', (req, res) => res.type('json').send(history.version(req.params.id)))
  app.post('/api/versions', (req, res) => {
    const version = versionInput.parse(req.body)
    const size = res.locals.workspaceSize
    if (size) {
      const { canvas, ...metadata } = version
      const bytes = size.bytes - Buffer.byteLength(JSON.stringify(metadata) + ',"canvas":')
      if (!fitsWorkspace(bytes, outputBytes({ canvases: [canvas] }), size.outputLimit))
        throw new Problem(413, tooLarge)
    }
    res.json(history.saveVersion(version))
  })

  async function dispatch(input: unknown, signal: AbortSignal, queued = false): Promise<Reply> {
    const job = parseJob(input, !!subscription)
    const snapshot = readSnapshot(job, z.object({ snapshot: z.unknown().optional() }).parse(input).snapshot)
    const prior = history.previous(job, snapshot)
    if (prior) {
      if (prior.error) throw new Problem(Number(prior.status), String(prior.error))
      if (!prior.reply) throw new Problem(409, '이미 요청한 작업입니다. 처리 또는 과금 여부를 확인하세요.')
      return JSON.parse(String(prior.reply))
    }
    if (!queued && busy) throw new Problem(409, '다른 작업이 진행 중입니다. 완료 후 실행하세요.')
    const sources = job.images.map(assets.get)
    const target = snapshot?.graph.nodes.find((node) => node.id === job.node)?.data
    if (snapshot && target?.character) {
      if (job.kind === 'analyze' && sources.length > 15)
        throw new Problem(400, '특징 추출에는 사진을 최대 15장까지 사용할 수 있습니다.')
      const hashes = new Set(sources.map((source) => source.hash))
      if (hashes.size !== sources.length || repeatedImageInput(snapshot.graph as Graph, job.node, snapshot.lane))
        throw new Problem(400, '서로 다른 사진을 선택하세요.')
    }
    if (snapshot && target && (isAdReview(target) || target.campaign)) {
      const photos = imageInputs(snapshot.graph as Graph, job.node).map((node) => node.data)
      const hashes = new Map(sources.map(({ asset, hash }) => [asset.id, hash]))
      const issue = missingCampaignReferences(photos, job.kind, hashes)
      if (issue) throw new Problem(400, issue)
    }
    const prices =
      subscription || job.kind === 'upscale' ? null : job.kind === 'generate' ? rates.image : rates.text
    // Reserve before sending. An unanswered request after a crash must never be replayed automatically.
    history.reserve(job, prices, snapshot)
    if (!queued) busy = true
    try {
      const { buffers, usage, cost, text } = await execute(job, sources, subscription, signal)
      db.prepare('UPDATE jobs SET usage = ?, cost = ? WHERE id = ?').run(
        JSON.stringify(usage ?? null),
        cost ?? null,
        job.id,
      )
      if (!text && !buffers.length) throw new Problem(502, '응답에 결과가 없습니다. 요청 내역을 확인하세요.')
      const reply: Reply = { assets: [], text, cost }
      for (const [i, bytes] of buffers.entries()) {
        const name = job.kind === 'upscale' ? sources[0].asset.name + ' 2×' : '시안 ' + (i + 1)
        reply.assets.push(
          await assets.save(bytes, name, {
            jobId: job.id,
            model: job.model,
            prompt: job.prompt,
            cost,
            settings:
              job.kind === 'generate'
                ? { ratio: job.ratio, quality: job.quality, count: job.count }
                : undefined,
          }),
        )
      }
      db.prepare('UPDATE jobs SET reply = ? WHERE id = ?').run(JSON.stringify(reply), job.id)
      return reply
    } catch (error) {
      const problem = safeError(error)
      db.prepare('UPDATE jobs SET error = ?, status = ? WHERE id = ?').run(
        problem.message,
        problem.status,
        job.id,
      )
      throw problem
    } finally {
      if (!queued) busy = false
    }
  }
  const runtime =
    subscription &&
    installRuntime(
      app,
      db,
      docs,
      assets,
      (input, signal) => dispatch(input, signal, true),
      () => busy,
    )
  app.post('/api/job', async (req, res) => {
    const cancel = new AbortController()
    res.once('close', () => cancel.abort())
    if (runtime?.processing()) throw new Problem(409, '다른 작업이 진행 중입니다. 완료 후 실행하세요.')
    try {
      res.json(await dispatch(req.body, cancel.signal))
    } finally {
      runtime?.wake()
    }
  })

  app.use('/api', () => {
    throw new Problem(404, '요청한 경로를 찾지 못했습니다.')
  })
  const errors: ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent) return next(error)
    if (error instanceof z.ZodError || error.type === 'entity.parse.failed')
      return res.status(400).json({ error: '입력값과 작업 설정을 확인하세요.' })
    if (error.type === 'entity.too.large')
      return res.status(413).json({
        error:
          req.method === 'POST' && error.limit === planLimit
            ? '실행 계획은 32MB까지 보낼 수 있습니다. 캔버스 크기를 줄이세요.'
            : tooLarge,
      })
    if (error instanceof multer.MulterError)
      return res.status(413).json({ error: '파일 한 장당 최대 32MB까지 올릴 수 있습니다.' })
    const problem = safeError(error)
    res.status(problem.status).json({ error: problem.message })
  }
  app.use(errors)
  return app
}
