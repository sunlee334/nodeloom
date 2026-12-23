import { createFalClient } from '@fal-ai/client'
import { z } from 'zod'
import { reelModes, type ReelMode } from '../../shared/reels.ts'
import type { JsonRequest, VideoProvider } from './engines.ts'

export const falModels: Record<ReelMode, string> = {
  motion: 'fal-ai/kling-video/v3/standard/motion-control',
  replace: 'fal-ai/kling-video/o3/standard/video-to-video/edit',
  style: 'fal-ai/kling-video/o3/standard/video-to-video/reference',
}

const queue = 'https://queue.fal.run/'
function mediaUrl(value: string) {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !/(^|\.)fal\.media$/.test(url.hostname)
  )
    throw new Error()
  return url
}

export function falEngine(key: string | undefined, json: JsonRequest): VideoProvider {
  const headers = { Authorization: 'Key ' + key }
  return {
    modes: key ? [...reelModes] : [],
    async prepare({ draft, model, instruction }, files) {
      const signal = AbortSignal.timeout(180000)
      const { storage } = createFalClient({
        credentials: key,
        retry: { maxRetries: 0 },
        fetch: (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (new Headers(init?.headers).has('authorization')) {
            if (url.origin !== 'https://rest.fal.ai') throw new Error()
          } else mediaUrl(url.href)
          return fetch(url, { ...init, signal, redirect: 'error' })
        },
      })
      async function upload(file: File) {
        const url = await storage.upload(file, {
          lifecycle: { expiresIn: '1d' },
          multipart: { maxAttemptsPerPart: 1 },
        })
        return mediaUrl(url).href
      }
      const face = await upload(files.face)
      const body = await upload(files.body)
      const clip = await upload(files.video)
      const common = {
        prompt: instruction,
        video_url: clip,
        elements: [{ frontal_image_url: face, reference_image_urls: [body] }],
        enable_safety_checker: true,
      }
      const mode = {
        motion: { image_url: body, character_orientation: 'video', keep_original_sound: false },
        replace: { keep_audio: false },
        style: {
          keep_audio: false,
          aspect_ratio: '9:16',
          duration: String((draft.endMs - draft.startMs) / 1000),
        },
      }[draft.mode]
      return async () => {
        const result = await json(queue + model, {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'X-Fal-No-Retry': '1',
            'X-Fal-Store-IO': '0',
            'X-Fal-Object-Lifecycle-Preference': JSON.stringify({ expiration_duration_seconds: 86400 }),
          },
          body: JSON.stringify({ ...common, ...mode }),
        })
        return z.object({ request_id: z.string() }).parse(result).request_id
      }
    },
    async poll(id) {
      const base = queue + 'fal-ai/kling-video/requests/' + id
      const status = z
        .object({
          status: z.enum(['IN_QUEUE', 'IN_PROGRESS', 'COMPLETED']),
          error: z.string().nullish(),
          error_type: z.string().nullish(),
        })
        .parse(await json(base + '/status', { headers }))
      if (status.status !== 'COMPLETED') return 'pending'
      if (status.error || status.error_type) return 'failed'
      const { video } = z
        .object({ video: z.object({ url: z.string() }) })
        .parse(await json(base, { headers }))
      return mediaUrl(video.url)
    },
  }
}
