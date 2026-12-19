import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { connectionFile, type SubscriptionReply, type SubscriptionRequest } from '../shared/chatgpt.ts'
import type { Status } from '../shared/model.ts'
import { Problem } from './jobs.ts'

export type Subscription = {
  catalog: () => Promise<NonNullable<Status['chatgpt']>>
  generate: (request: SubscriptionRequest, signal?: AbortSignal) => Promise<SubscriptionReply>
}

export class UnsentJob extends Problem {
  constructor(message: string) {
    super(503, message)
  }
}

const connection = z.object({ port: z.number().int().min(1).max(65535), token: z.uuid() })
const catalog = z
  .array(
    z.object({
      id: z.string().min(1),
      label: z.string(),
      isDefault: z.boolean(),
      vision: z.boolean(),
      defaultEffort: z.string().min(1),
      efforts: z.array(z.string().min(1)).nonempty(),
    }),
  )
  .nonempty()
const reply = z.object({ images: z.array(z.string().min(1)).max(10), text: z.string().optional() })

export function chatGPT(directory: string): Subscription {
  const config = process.env.NODELOOM_CHATGPT_HOST
  const host = config === 'chatgpt' || config === 'host.docker.internal' ? config : '127.0.0.1'
  const ticket = join(process.env.NODELOOM_CHATGPT_DIR || directory, connectionFile)
  const source = host === 'chatgpt' ? { connection: 'docker' as const } : {}
  const offline =
    host === 'chatgpt'
      ? 'Docker의 ChatGPT 연결 서비스를 확인하고 모델을 새로고침하세요.'
      : 'Mac에서 codex login 후 npm run chatgpt를 실행하고 모델을 새로고침하세요.'

  async function readTicket() {
    try {
      return connection.parse(JSON.parse(await readFile(ticket, 'utf8')))
    } catch {
      throw new UnsentJob(offline)
    }
  }

  async function request(job?: SubscriptionRequest, signal?: AbortSignal) {
    try {
      const { port, token } = await readTicket()
      const timeout = AbortSignal.timeout(job ? 900000 : 10000)
      const response = await fetch(`http://${host}:${port}/${job ? 'run' : 'models'}`, {
        method: job ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: job ? JSON.stringify(job) : undefined,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      const data = await response.json()
      if (!response.ok) {
        const message = typeof data?.error === 'string' ? data.error : offline
        if (response.status === 409) throw new UnsentJob(message)
        throw new Problem(response.status === 422 ? 422 : 503, message)
      }
      return data
    } catch (e) {
      if (e instanceof Problem) throw e
      if (signal?.aborted) throw new Problem(409, 'ChatGPT 작업을 중단했습니다.')
      if (job && e instanceof Error && e.name === 'TimeoutError')
        throw new Problem(504, 'ChatGPT 응답 시간이 초과됐습니다. 구독 사용량을 확인하세요.')
      throw new Problem(503, offline)
    }
  }
  return {
    async catalog() {
      try {
        return { ...source, models: catalog.parse(await request()) }
      } catch (e) {
        return { ...source, models: [], error: e instanceof Problem ? e.message : offline }
      }
    },
    async generate(job, signal) {
      const result = reply.safeParse(await request(job, signal))
      if (!result.success) throw new Problem(502, 'ChatGPT 응답을 확인할 수 없습니다.')
      return result.data
    },
  }
}
