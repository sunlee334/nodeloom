export const reelModes = ['motion', 'replace', 'style'] as const
export type ReelMode = (typeof reelModes)[number]
export type ReelEngine = 'fal' | 'local'
export const maxReelBytes = 200 * 1024 * 1024
export const maxReelMs = 180_000
export const maxEditMs = 90_000
export const maxShots = 8
export const maxCaption = 90
export const traits = ['face', 'hair', 'skin', 'build', 'figure', 'limbs', 'outfit'] as const
export type ReelTrait = (typeof traits)[number]
export type ReelRange = { startMs: number; endMs: number }
export type Shot = ReelRange & { mediaId: string }
export type ReelInfo = { durationMs: number; width: number; height: number; hasAudio: boolean }
export type ReelMedia = ReelInfo & {
  id: string
  name: string
  kind: 'video' | 'music' | 'generated' | 'export'
  created: number
}
export type ReelDraft = Shot & {
  engine: ReelEngine
  mode: ReelMode
  faceId: string
  bodyId: string
  appearance: string
  preserve: ReelTrait[]
  prompt: string
}
export type ReelPlan = {
  id: string
  draft: ReelDraft
  instruction: string
  model: string
  costMillis: number
}
export type ReelRun = ReelPlan & {
  created: number
  state: 'submitting' | 'pending' | 'done' | 'failed' | 'uncertain'
  error?: string
  result?: ReelMedia
  requestId?: string
}
export type ReelCatalog = {
  engines: Record<ReelEngine, ReelMode[]>
  media: ReelMedia[]
  runs: ReelRun[]
}
export type ReelCaption = ReelRange & { text: string; position: 'top' | 'center' | 'bottom' }
export type ReelEdit = {
  shots: Shot[]
  fit: 'contain' | 'cover'
  keepAudio: boolean
  musicId?: string
  musicVolume: number
  captions: ReelCaption[]
}

export function validRange({ startMs, endMs }: ReelRange, durationMs: number, mode?: ReelMode) {
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs > durationMs)
    return false
  const length = endMs - startMs
  if (!mode) return length >= 500 && length <= maxEditMs
  return length >= 3000 && length <= (mode === 'motion' ? 30000 : 15000) && length % 1000 === 0
}

// A generation range is validated in whole seconds. The price unit is one thousandth of a dollar.
export function quoteMillis(engine: ReelEngine, { startMs, endMs }: ReelRange) {
  return engine === 'local' ? 0 : ((endMs - startMs) / 1000) * 126
}
