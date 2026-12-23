import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  maxCaption,
  maxEditMs,
  maxShots,
  quoteMillis,
  reelModes,
  traits,
  validRange,
  type ReelEdit,
  type ReelMedia,
  type ReelMode,
  type ReelPlan,
  type ReelTrait,
} from '../../shared/reels.ts'
import { id, Problem } from '../jobs.ts'
import { falModels } from './engines.ts'

const range = { startMs: z.int().nonnegative(), endMs: z.int().positive() }
const shot = z.strictObject({ ...range, mediaId: z.uuid() })
const draft = shot.extend({
  mode: z.enum(reelModes),
  engine: z.enum(['fal', 'local']),
  faceId: id,
  bodyId: id,
  appearance: z.string().trim().max(2048),
  preserve: z
    .array(z.enum(traits))
    .max(traits.length)
    .refine((v) => new Set(v).size === v.length),
  prompt: z.string().trim().max(1000),
})
const directions: Record<ReelMode, string> = {
  motion:
    'Animate the full-body reference using the movement and timing of the reference clip. Use @Element1 for the character.',
  replace:
    'Replace the main person in @Video1 with @Element1. Keep the original action, background, lighting and camera unless directed otherwise.',
  style:
    'Create a new shot featuring @Element1. Borrow the tempo, mood, camera motion and framing of @Video1.',
}
const labels: Record<ReelTrait, string> = {
  face: 'facial features',
  hair: 'hair',
  skin: 'skin tone and texture',
  build: 'height and proportions',
  figure: 'body shape',
  limbs: 'arm and leg proportions',
  outfit: 'clothing and accessories',
}

type Lookup = (id: string) => ReelMedia
function validateShot(lookup: Lookup, input: z.infer<typeof shot>, mode?: ReelMode) {
  const media = lookup(input.mediaId)
  if (media.kind === 'music' || !validRange(input, media.durationMs, mode))
    throw new Problem(400, '영상 길이와 선택 구간을 확인하세요.')
}

export function planReel(input: unknown, lookup: Lookup): ReelPlan {
  const d = draft.parse(input)
  validateShot(lookup, d, d.mode)
  const instruction = [
    directions[d.mode],
    d.mode === 'replace' && !d.preserve.includes('outfit') && 'Keep the source video wardrobe.',
    d.preserve.length
      ? 'Preserve ' + d.preserve.map((k) => labels[k]).join(', ') + ' from the character references.'
      : '',
    d.appearance && 'Character reference (use for selected traits): ' + d.appearance,
    d.prompt,
  ]
    .filter(Boolean)
    .join('\n')
  if (instruction.length > 2500)
    throw new Problem(400, '생성 지시가 2,500자를 넘습니다. 외형이나 장면 설명을 줄이세요.')
  return {
    id: randomUUID(),
    draft: d,
    instruction,
    model: d.engine === 'fal' ? falModels[d.mode] : 'comfyui/' + d.mode,
    costMillis: quoteMillis(d.engine, d),
  }
}

const edit = z.strictObject({
  shots: z.array(shot).min(1).max(maxShots),
  fit: z.enum(['cover', 'contain']),
  keepAudio: z.boolean(),
  musicId: z.uuid().optional(),
  musicVolume: z.number().min(0).max(1),
  captions: z
    .array(
      z.strictObject({
        ...range,
        text: z
          .string()
          .trim()
          .min(1)
          .max(maxCaption)
          .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f]*$/),
        position: z.enum(['top', 'center', 'bottom']),
      }),
    )
    .max(8),
})

export function readEdit(input: unknown, lookup: Lookup): ReelEdit {
  const result = edit.parse(input)
  let length = 0
  for (const clip of result.shots) {
    validateShot(lookup, clip)
    length += clip.endMs - clip.startMs
  }
  if (length > maxEditMs) throw new Problem(400, '전체 편집 길이는 90초까지입니다.')
  if (result.musicId && lookup(result.musicId).kind !== 'music')
    throw new Problem(400, '음악 파일을 선택하세요.')
  let previousEnd = 0
  for (const c of result.captions) {
    if (c.startMs < previousEnd || c.endMs > length || c.endMs - c.startMs < 100)
      throw new Problem(400, '영상 범위 내에서 자막을 겹치지 않게 시간순으로 지정하세요.')
    previousEnd = c.endMs
  }
  return result
}
