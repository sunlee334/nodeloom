import { openAsBlob } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import { maxReelBytes, type ReelCatalog, type ReelMode, type ReelPlan } from '../../shared/reels.ts'
import { comfyEngine } from './comfy.ts'
import { falEngine, falModels } from './fal.ts'

export { falModels }

type Sources<T> = { video: T; face: T; body: T }
export interface ReelEngines {
  available(): ReelCatalog['engines']
  submit(plan: ReelPlan, files: Sources<string>): Promise<string>
  poll(plan: ReelPlan, requestId: string, output: string): Promise<'pending' | 'done' | 'failed' | 'expired'>
}

export type JsonRequest = (url: string, init?: RequestInit) => Promise<unknown>
export type VideoProvider = {
  modes: ReelMode[]
  prepare(plan: ReelPlan, files: Sources<File>): Promise<() => Promise<unknown>>
  poll(id: string): Promise<URL | 'pending' | 'failed'>
}

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)

export class PreparationFailed extends Error {
  constructor() {
    super('생성 자료를 준비하지 못했습니다. 파일과 엔진 설정을 확인하세요.')
  }
}

class ProviderError extends Error {
  readonly status: number
  constructor(status: number) {
    super()
    this.status = status
  }
}

async function* limitedBody(response: Response, limit: number) {
  if (
    !response.ok ||
    response.status === 206 ||
    !response.body ||
    Number(response.headers.get('content-length')) > limit
  ) {
    await response.body?.cancel()
    throw new ProviderError(response.status)
  }
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > limit) throw new Error()
    yield chunk
  }
  if (!size) throw new Error()
}

const json: JsonRequest = async (url, init) => {
  const response = await fetch(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(init?.body instanceof FormData ? 120000 : 30000),
  })
  const chunks = []
  for await (const chunk of limitedBody(response, 4 * 1024 * 1024)) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function photo(path: string) {
  const image = sharp(path, { limitInputPixels: 32_000_000 }).autoOrient()
  const { width, height } = (await image.metadata()).autoOrient
  const longest = Math.max(width, height)
  const scale = Math.min(2048 / longest, Math.max(1, 340 / Math.min(width, height)))
  const shortest = Math.max(340, Math.ceil((longest * scale) / 2.5))
  const bytes = await image
    .resize({
      width: Math.max(shortest, Math.round(width * scale)),
      height: Math.max(shortest, Math.round(height * scale)),
      fit: 'contain',
    })
    .jpeg({ quality: 94 })
    .toBuffer()
  return new File([new Uint8Array(bytes)], randomUUID() + '.jpg', { type: 'image/jpeg' })
}

export function reelEngines(): ReelEngines {
  const providers = {
    fal: falEngine(process.env.FAL_KEY?.trim(), json),
    local: comfyEngine(json),
  }
  function provider({ draft: { engine, mode }, model }: ReelPlan) {
    const expected = engine === 'fal' ? falModels[mode] : 'comfyui/' + mode
    if (expected !== model || !providers[engine].modes.includes(mode))
      throw new Error('영상 엔진과 모드 설정을 확인하세요.')
    return providers[engine]
  }
  return {
    available: () => ({ fal: [...providers.fal.modes], local: [...providers.local.modes] }),
    async submit(plan, files) {
      let send: () => Promise<unknown>
      try {
        const backend = provider(plan)
        const clip = await openAsBlob(files.video)
        if (!clip.size || clip.size > maxReelBytes) throw new Error()
        const video = new File([clip], randomUUID() + '.mp4', { type: 'video/mp4' })
        const face = await photo(files.face)
        const body = await photo(files.body)
        send = await backend.prepare(plan, { video, face, body })
      } catch {
        throw new PreparationFailed()
      }
      try {
        return identifier.parse(await send())
      } catch {
        throw new Error('영상 생성 요청의 접수 여부를 확인하세요.')
      }
    },
    async poll(plan, requestId, output) {
      const backend = provider(plan)
      try {
        const result = await backend.poll(identifier.parse(requestId))
        if (typeof result === 'string') return result
        const response = await fetch(result, { redirect: 'error', signal: AbortSignal.timeout(120000) })
        const file = await open(output, 'wx', 0o600)
        try {
          await file.writeFile(limitedBody(response, maxReelBytes))
        } catch (error) {
          await rm(output, { force: true })
          throw error
        } finally {
          await file.close()
        }
        return 'done'
      } catch (error) {
        if (error instanceof ProviderError && error.status === 410) return 'expired'
        if (error instanceof ProviderError && error.status === 422) return 'failed'
        throw new Error('영상 엔진의 응답을 확인할 수 없습니다. 잠시 후 다시 조회하세요.')
      }
    },
  }
}
