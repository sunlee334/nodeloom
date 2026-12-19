import express, { type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import type { SubscriptionRequest, SubscriptionReply } from '../shared/chatgpt.ts'
import type { GPTModel } from '../shared/model.ts'
import { CodexError, UnsupportedModel } from './codex.ts'

type Codex = {
  catalog: () => Promise<GPTModel[]>
  generate: (job: SubscriptionRequest, signal: AbortSignal) => Promise<SubscriptionReply>
}

const input = z.strictObject({
  kind: z.enum(['generate', 'assistant', 'analyze']),
  model: z.string().min(1).max(256),
  effort: z.string().min(1).max(64),
  prompt: z.string().min(1).max(32000),
  count: z.number().int().min(1).max(10),
  ratio: z.enum(['1:1', '3:2', '2:3']),
  quality: z.enum(['low', 'medium', 'high']),
  images: z.array(z.string().regex(/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/)).max(16),
})

export function bridge(token: string, codex: Codex) {
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    if (req.get('Origin') || req.get('Authorization') !== 'Bearer ' + token) {
      res.sendStatus(403)
      return
    }
    res.set('Cache-Control', 'no-store')
    next()
  })
  app.get('/models', async (_req, res) => {
    res.json(await codex.catalog())
  })
  let busy = false
  app.post('/run', express.json({ limit: '50mb' }), async (req, res) => {
    const job = input.parse(req.body)
    if (busy) {
      res.status(409).json({ error: '다른 ChatGPT 작업이 진행 중입니다.' })
      return
    }
    const cancel = new AbortController()
    res.once('close', () => cancel.abort())
    if (res.destroyed) return
    busy = true
    try {
      res.json(await codex.generate(job, cancel.signal))
    } finally {
      busy = false
    }
  })
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof z.ZodError || error.type === 'entity.parse.failed' || error.type === 'entity.too.large')
      return res.status(400).json({ error: 'ChatGPT로 보낼 요청을 확인하세요.' })
    const message = error instanceof CodexError ? error.message : 'Mac에서 Codex 로그인 상태와 모델 설정을 확인하세요.'
    res.status(error instanceof UnsupportedModel ? 422 : 503).json({ error: message })
  }
  return app.use(errors)
}
