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
const offline = 'Mac에서 codex login 후 npm run chatgpt를 실행하고 모델을 새로고침하세요.'

export function chatGPT(directory: string): Subscription {
  const host =
    process.env.NODELOOM_CHATGPT_HOST === 'host.docker.internal' ? 'host.docker.internal' : '127.0.0.1'
  async function request(job?: SubscriptionRequest, signal?: AbortSignal) {
    try {
      const raw = await readFile(join(directory, connectionFile), 'utf8')
      const { port, token } = connection.parse(JSON.parse(raw))
      const timeout = AbortSignal.timeout(job ? 900000 : 10000)
      const response = await fetch(`http://${host}:${port}/${job ? 'run' : 'models'}`, {
        method: job ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: job ? JSON.stringify(job) : undefined,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      const data = await response.json()
      if (!response.ok) throw new Problem(503, typeof data?.error === 'string' ? data.error : offline)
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
        return { models: catalog.parse(await request()) }
      } catch (e) {
        return { models: [], error: e instanceof Problem ? e.message : offline }
      }
    },
    async generate(job, signal) {
      const result = reply.safeParse(await request(job, signal))
      if (!result.success) throw new Problem(502, 'ChatGPT 응답을 확인할 수 없습니다.')
      return result.data
    },
  }
}
