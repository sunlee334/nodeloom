import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { Router, type Express, type Request, type Response } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { maxReelBytes, type ReelPlan, type ReelRun } from '../../shared/reels.ts'
import { Problem } from '../jobs.ts'
import type { library } from '../storage/assets.ts'
import { PreparationFailed, reelEngines, type ReelEngines } from './engines.ts'
import { cutReference, normalize, render } from './media.ts'
import { planReel, readEdit } from './plans.ts'
import { reelStore, uncertainMessage } from './store.ts'

async function upload(req: Request, res: Response, dir: string) {
  const read = multer({
    dest: dir,
    defParamCharset: 'utf8',
    limits: { fileSize: maxReelBytes + 1, files: 1, fields: 1, fieldSize: 16 },
  }).single('file')
  await new Promise<void>((resolve, reject) =>
    read(req, res, (error) => {
      if (error) reject(new Problem(400, '파일 한 개를 200MB 이내로 올리세요.'))
      else resolve()
    }),
  )
  if (!req.file) throw new Problem(400, '미디어 파일을 선택하세요.')
  const kind = z.enum(['video', 'music']).parse(req.body.kind)
  const name = req.file.originalname.replace(/[\\/\x00-\x1f]/g, '_').slice(0, 150)
  const file = join(dir, kind === 'music' ? 'music.m4a' : 'clip.mp4')
  const info = await normalize(req.file.path, file, kind)
  return { kind, name, file, info }
}

export function installReels(
  app: Express,
  db: DatabaseSync,
  dataDir: string,
  assets: ReturnType<typeof library>,
  engines: ReelEngines = reelEngines(),
) {
  const router = Router()
  const store = reelStore(db, dataDir)
  const sessionPlans = new Map<string, ReelPlan>()
  const polling = new Set<string>()
  const enabled = (plan: ReelPlan) => engines.available()[plan.draft.engine].includes(plan.draft.mode)
  const unavailable = () => new Problem(409, '선택한 영상 엔진의 설정과 모드 지원 여부를 확인하세요.')
  let rendering = false
  async function local<T>(work: (dir: string) => Promise<T>) {
    if (rendering) throw new Problem(409, '다른 영상 처리 중입니다. 잠시 후 다시 시도하세요.')
    rendering = true
    try {
      return await store.stage(work)
    } finally {
      rendering = false
    }
  }

  router.get('/', (_req, res) => res.json({ ...store.catalog(), engines: engines.available() }))

  router.post('/media', async (req, res) => {
    const item = await local(async (dir) => {
      const { file, info, kind, name } = await upload(req, res, dir)
      return store.publish(file, info, kind, name)
    })
    res.json(item)
  })
  router.get('/media/:id', (req, res) => {
    const { path, info } = store.file(z.uuid().parse(req.params.id))
    res.type(info.kind === 'music' ? 'audio/mp4' : 'video/mp4').sendFile(path)
  })
  router.get('/media/:id/download', (req, res) => {
    const { path, info } = store.file(z.uuid().parse(req.params.id))
    res.download(
      path,
      'nodeloom-' + info.kind + '-' + info.id.slice(0, 8) + (info.kind === 'music' ? '.m4a' : '.mp4'),
    )
  })
  router.post('/export', async (req, res) => {
    const edit = readEdit(req.body, store.media)
    const files = new Map(edit.shots.map((s) => [s.mediaId, store.file(s.mediaId)]))
    if (edit.musicId) files.set(edit.musicId, store.file(edit.musicId))
    const result = await local(async (dir) => {
      const output = join(dir, 'reel.mp4')
      const info = await render(edit, files, output)
      return store.publish(output, info, 'export', 'Reel · ' + files.get(edit.shots[0].mediaId)!.info.name)
    })
    res.json(result)
  })

  router.post('/plans', (req, res) => {
    const plan = planReel(req.body, store.media)
    assets.get(plan.draft.faceId)
    assets.get(plan.draft.bodyId)
    if (sessionPlans.size >= 100) sessionPlans.delete(sessionPlans.keys().next().value!)
    sessionPlans.set(plan.id, plan)
    res.json(plan)
  })

  router.post('/plans/:id/approve', async (req, res) => {
    const id = z.uuid().parse(req.params.id)
    z.strictObject({ approved: z.literal(true) }).parse(req.body)
    const existing = store.run(id)
    if (existing) return res.json(existing)
    const plan = sessionPlans.get(id)
    if (!plan) throw new Problem(409, '검토한 요청이 만료되었습니다. 다시 검토하세요.')
    if (!enabled(plan)) throw unavailable()
    const { draft } = plan
    const source = store.file(draft.mediaId)
    const face = assets.get(draft.faceId).path
    const body = assets.get(draft.bodyId).path
    const result = await local(async (dir) => {
      const run: ReelRun = { ...plan, state: 'submitting', created: Date.now() }
      if (!store.reserve(run)) return store.run(id)!
      sessionPlans.delete(id)
      const video = join(dir, 'reference.mp4')
      try {
        await cutReference(source.path, video, draft)
      } catch (error) {
        const message = error instanceof Problem ? error.message : '참고 영상을 준비하지 못했습니다.'
        return store.update({ ...run, state: 'failed', error: message }, 'submitting')
      }
      let requestId: string
      try {
        requestId = await engines.submit(plan, { video, body, face })
        if (!requestId) throw new Error()
      } catch (error) {
        if (error instanceof PreparationFailed)
          return store.update({ ...run, state: 'failed', error: error.message }, 'submitting')
        return store.update({ ...run, state: 'uncertain', error: uncertainMessage }, 'submitting')
      }
      return store.update({ ...run, state: 'pending', requestId }, 'submitting')
    })
    res.json(result)
  })

  router.post('/runs/:id/refresh', async (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const run = store.run(id)
    if (!run) throw new Problem(404, '작업을 찾을 수 없습니다.')
    const requestId = run.requestId
    if (run.state !== 'pending' || !requestId || polling.has(id)) return res.json(run)
    if (!enabled(run)) throw unavailable()
    polling.add(id)
    try {
      await local(async (dir) => {
        const download = join(dir, 'download.mp4')
        const state = await engines.poll(run, requestId, download)
        if (state === 'failed' || state === 'expired') {
          const error =
            state === 'expired'
              ? '영상 보관 기한이 만료되었습니다. 제공자의 작업 내역을 확인하세요.'
              : '영상 엔진이 생성을 완료하지 못했습니다.'
          store.update({ ...run, state: 'failed', error }, 'pending')
        }
        if (state !== 'done') return
        const output = join(dir, 'generated.mp4')
        const info = await normalize(download, output, 'video')
        store.publish(
          output,
          info,
          'generated',
          run.draft.mode + ' · ' + store.media(run.draft.mediaId).name,
          run,
        )
      })
      res.json(store.run(id))
    } catch (error) {
      if (error instanceof Problem) throw error
      throw new Problem(502, '결과를 가져오지 못했습니다. 다시 생성하지 말고 상태를 확인하세요.')
    } finally {
      polling.delete(id)
    }
  })

  app.use('/api/reels', router)
}
