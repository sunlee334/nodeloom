import type { Job } from './model'

export const rates = {
  image: { input: 5, reference: 8, output: 30 },
  text: { input: 0.75, cached: 0.075, output: 4.5 }
} as const

const outputTokens = {
  square: { low: 824, medium: 1449, high: 1756 },
  portraitOrLandscape: { low: 664, medium: 1132, high: 1372 }
}

export function estimateJob(job: Omit<Job, 'id' | 'canvas' | 'node'>): number {
  if (job.kind === 'upscale') return 0
  // Budget 1 token per 2 characters, 1,000 per reference and 500 per text reply.
  const prompt = Math.ceil(job.prompt.length / 2)
  const references = job.images.length * 1000
  if (job.kind !== 'generate') {
    return ((prompt + references) * rates.text.input + 500 * rates.text.output) / 1e6
  }
  const tokens = job.ratio === '2:3' || job.ratio === '3:2'
    ? outputTokens.portraitOrLandscape : outputTokens.square
  const quality = job.quality === 'low' || job.quality === 'high' ? job.quality : 'medium'
  const output = tokens[quality] * (job.count ?? 1)
  return (prompt * rates.image.input + references * rates.image.reference + output * rates.image.output) / 1e6
}
