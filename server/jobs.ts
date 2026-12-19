import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import sharp from 'sharp'
import OpenAI, { toFile } from 'openai'
import { z } from 'zod'
import { rates } from '../shared/price.ts'
import type { Asset } from '../shared/model.ts'
import type { Subscription } from './subscription.ts'

export const imageModel = 'gpt-image-2.6-flare'
export const textModel = 'gpt-5.4-mini'
const localModel = 'ESRGAN Slim 2×'
const sizes = { '1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536' }
export const id = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\0]+$/)
const fields = z.object({
  id,
  canvas: id,
  node: id,
  kind: z.enum(['assistant', 'analyze', 'generate', 'upscale']),
  prompt: z.string().max(32000),
  model: id.optional(),
  optimizeReferences: z.boolean().optional(),
  effort: id.optional(),
  images: z
    .array(id)
    .max(16)
    .transform((images) => [...new Set(images)]),
  count: z.number().int().min(1).max(10).default(1),
  ratio: z.enum(['1:1', '3:2', '2:3']).default('1:1'),
  quality: z.enum(['low', 'medium', 'high']).default('medium'),
})

export function parseJob(input: unknown, subscription: boolean) {
  const job = fields.parse(input)
  const { kind, images } = job
  if (kind === 'upscale') {
    if (images.length !== 1) throw new Problem(400, '확대할 이미지를 한 장만 선택하세요.')
    delete job.effort
    return { ...job, model: localModel }
  }
  if (kind === 'analyze' && !images.length) throw new Problem(400, '분석할 이미지를 연결하세요.')
  if (kind === 'assistant' && images.length) throw new Problem(400, 'AI Assistant에는 텍스트만 연결하세요.')
  const prompt =
    job.prompt.trim() || (kind === 'analyze' ? '이미지의 특징을 한국어로 자세히 설명해 주세요.' : '')
  if (!prompt) throw new Problem(400, '프롬프트를 입력하세요.')
  if (subscription) {
    if (!job.model || !job.effort) throw new Problem(400, 'ChatGPT 설정에서 GPT와 추론 강도를 확인하세요.')
    return { ...job, model: job.model, prompt }
  }
  if (job.effort) throw new Problem(409, 'ChatGPT 구독 연결이 필요합니다. 설정을 새로고침하세요.')
  const models = kind === 'generate' ? [imageModel, 'gpt-image-2.6-sunburst'] : [textModel]
  const model = job.model || models[0]
  if (!models.includes(model)) throw new Problem(400, '지원하지 않는 모델입니다.')
  return { ...job, model, prompt }
}

export class Problem extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function safeError(error: unknown): Problem {
  if (error instanceof Problem) return error
  if (error instanceof OpenAI.APIError) {
    if (error.status === 401) return new Problem(401, 'OpenAI API 키 인증에 실패했습니다. 키를 확인하세요.')
    if (error.status === 403) return new Problem(403, 'OpenAI 조직 인증 및 모델 접근 권한을 확인하세요.')
    if (
      error.code === 'insufficient_quota' ||
      error.code === 'billing_hard_limit_reached' ||
      error.status === 402
    )
      return new Problem(402, 'OpenAI 크레딧이 부족하거나 결제 한도에 도달했습니다.')
    if (error.status === 429)
      return new Problem(429, 'OpenAI 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.')
    if (error.status === 400)
      return new Problem(400, 'OpenAI에서 요청을 거절했습니다. 입력과 설정을 확인하세요.')
    return new Problem(502, 'OpenAI 응답을 확인할 수 없습니다. 과금 여부를 확인한 뒤 다시 시도하세요.')
  }
  return new Problem(500, '로컬 작업에 실패했습니다. 파일과 저장 공간을 확인하세요.')
}

type Source = { asset: Asset; path: string; format: string; bytes: number }
type Result = { buffers: Buffer[]; text?: string; usage?: unknown; cost?: number }
type Job = ReturnType<typeof parseJob>

async function optimizedReferences(sources: Source[], signal?: AbortSignal) {
  const result: string[] = []
  let total = 0
  for (const { path } of sources) {
    signal?.throwIfAborted()
    const copy = await sharp(path)
      .autoOrient()
      .resize(1536, 1536, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer()
    total += copy.length
    if (total > 36 * 1024 ** 2)
      throw new Problem(400, '참조 이미지의 합계가 36MB를 넘습니다. 파일 크기를 줄이세요.')
    result.push('data:image/webp;base64,' + copy.toString('base64'))
  }
  return result
}

export async function execute(
  job: Job,
  sources: Source[],
  subscription?: Subscription,
  signal?: AbortSignal,
): Promise<Result> {
  if (job.kind === 'upscale') {
    const { asset, path } = sources[0]
    if (asset.width * asset.height > 4194304)
      throw new Problem(400, '로컬 확대는 4,194,304픽셀 이하 이미지를 지원합니다.')
    try {
      const worker = fileURLToPath(new URL('./upscale.ts', import.meta.url))
      const { stdout } = await promisify(execFile)(process.execPath, [worker, path], {
        signal,
        encoding: 'buffer',
        timeout: 300000,
        maxBuffer: 96 * 1024 ** 2,
        env: {},
      })
      return { buffers: [stdout], cost: 0 }
    } catch {
      throw new Problem(500, 'Mac에서 이미지 확대에 실패했습니다. 원본은 그대로 보존됩니다.')
    }
  }
  const { model, prompt } = job
  if (
    !(subscription && job.optimizeReferences) &&
    sources.reduce((sum, s) => sum + s.bytes, 0) > 36 * 1024 ** 2
  )
    throw new Problem(400, '참조 이미지의 합계가 36MB를 넘습니다. 파일 크기를 줄이세요.')
  const references = () =>
    Promise.all(
      sources.map(
        async ({ format, path }) => `data:image/${format};base64,${await readFile(path, 'base64')}`,
      ),
    )
  if (subscription) {
    if (!job.effort) throw new Problem(400, '추론 강도를 확인하세요.')
    const inputs = job.optimizeReferences ? await optimizedReferences(sources, signal) : await references()
    signal?.throwIfAborted()
    const { images, text } = await subscription.generate(
      {
        kind: job.kind,
        model,
        effort: job.effort,
        prompt,
        images: inputs,
        count: job.count,
        ratio: job.ratio,
        quality: job.quality,
      },
      signal,
    )
    if (job.kind === 'generate' ? images.length !== job.count : !text?.trim() || images.length)
      throw new Problem(502, 'ChatGPT에서 요청한 결과를 모두 받지 못했습니다.')
    return {
      buffers: images.map((image) => Buffer.from(image, 'base64')),
      text,
      usage: { provider: 'chatgpt' },
    }
  }
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) throw new Problem(503, '서버의 .env 파일에 OPENAI_API_KEY를 설정하고 다시 시작하세요.')
  const client = new OpenAI({ apiKey, baseURL: 'https://api.openai.com/v1', maxRetries: 0, logLevel: 'off' })

  if (job.kind === 'generate') {
    const params = { model, prompt, n: job.count, quality: job.quality, size: sizes[job.ratio] }
    const files = await Promise.all(
      sources.map(async ({ path, format }, index) =>
        toFile(await readFile(path), `ref-${index + 1}.${format}`, { type: 'image/' + format }),
      ),
    )
    signal?.throwIfAborted()
    const { data, usage } = files.length
      ? await client.images.edit({ ...params, image: files }, { signal })
      : await client.images.generate(params, { signal })
    const detail = usage?.input_tokens_details
    const cost =
      usage &&
      detail &&
      (detail.text_tokens * rates.image.input +
        detail.image_tokens * rates.image.reference +
        usage.output_tokens * rates.image.output) /
        1e6
    const buffers = (data ?? []).flatMap((item) =>
      item.b64_json ? [Buffer.from(item.b64_json, 'base64')] : [],
    )
    return { buffers, usage, cost }
  }

  const images = (await references()).map((image_url) => ({
    type: 'input_image' as const,
    detail: 'high' as const,
    image_url,
  }))
  signal?.throwIfAborted()
  const response = await client.responses.create(
    {
      model,
      store: false,
      max_output_tokens: 2048,
      input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, ...images] }],
    },
    { signal },
  )
  const { usage } = response
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0
  const cost =
    usage &&
    ((usage.input_tokens - cached) * rates.text.input +
      cached * rates.text.cached +
      usage.output_tokens * rates.text.output) /
      1e6
  return { buffers: [], text: response.output_text?.trim(), usage, cost }
}
