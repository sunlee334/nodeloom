import type { Job } from './model.ts'

export type SubscriptionRequest = {
  kind: Exclude<Job['kind'], 'upscale'>
  prompt: string
  model: string
  effort: string
  images: string[]
  count: number
  ratio: string
  quality: string
}

export type SubscriptionReply = { images: string[]; text?: string }

export const connectionFile = '.nodeloom-chatgpt.json'
