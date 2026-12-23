import type { InfluencerProfile } from '../../shared/model'
import { t } from '../../shared/i18n'
import {
  maxCaption,
  maxEditMs,
  maxShots,
  traits,
  validRange,
  type ReelCaption,
  type ReelDraft,
  type ReelEdit,
  type ReelMedia,
  type ReelRange,
  type Shot,
} from '../../shared/reels'

export type GenerationForm = Omit<ReelDraft, 'endMs'> & { durationMs: number; profileId: string }

export function defaultDraft(): GenerationForm {
  return {
    mode: 'motion',
    engine: 'fal',
    faceId: '',
    bodyId: '',
    appearance: '',
    preserve: [...traits],
    prompt: '',
    mediaId: '',
    startMs: 0,
    durationMs: 5000,
    profileId: '',
  }
}

export function requestDraft({ durationMs, profileId, ...draft }: GenerationForm): ReelDraft {
  return { ...draft, endMs: draft.startMs + durationMs }
}

function hasPhoto(profile: InfluencerProfile, draft: Pick<ReelDraft, 'faceId' | 'bodyId'>) {
  return profile.assetIds.some((photo) => photo === draft.faceId || photo === draft.bodyId)
}

export function reuseDraft({ endMs, ...draft }: ReelDraft, profiles: InfluencerProfile[]): GenerationForm {
  const matches = profiles.filter((p) => p.appearance === draft.appearance && hasPhoto(p, draft))
  return {
    ...draft,
    durationMs: endMs - draft.startMs,
    profileId: matches.length === 1 ? matches[0].id : '',
  }
}

export function applyProfile(draft: GenerationForm, profile: InfluencerProfile): GenerationForm {
  const [faceId, bodyId = faceId] = profile.assetIds
  return { ...draft, profileId: profile.id, faceId, bodyId, appearance: profile.appearance }
}

export function pickPhoto(
  draft: GenerationForm,
  role: 'bodyId' | 'faceId',
  id: string,
  profile?: InfluencerProfile,
) {
  const next = { ...draft, [role]: id }
  if (!profile || !hasPhoto(profile, next)) {
    next.profileId = ''
    if (profile?.appearance === next.appearance) next.appearance = ''
  }
  return next
}

export function freshEdit(source?: ReelMedia): ReelEdit {
  return {
    shots: source ? [firstShot(source)] : [],
    fit: 'contain',
    keepAudio: true,
    captions: [],
    musicVolume: 0.35,
  }
}

export function removeShot(shots: Shot[], current: number, removed: number) {
  const remaining = shots.filter((_, i) => i !== removed)
  const index = removed < current ? current - 1 : current
  return { shots: remaining, current: Math.max(0, Math.min(index, remaining.length - 1)) }
}

export const lengthMs = (range: ReelRange) => range.endMs - range.startMs

export function firstShot(media: ReelMedia, space = maxEditMs): Shot {
  return { mediaId: media.id, startMs: 0, endMs: Math.min(media.durationMs, space) }
}

export function totalMs(shots: Shot[]) {
  return shots.reduce((total, shot) => total + lengthMs(shot), 0)
}

export function nextCaption(captions: ReelCaption[], total: number): ReelCaption | undefined {
  const startMs = captions.at(-1)?.endMs ?? 0
  if (captions.length >= 8 || !Number.isSafeInteger(total - startMs) || total - startMs < 100) return
  return { startMs, endMs: Math.min(total, startMs + 2000), position: 'bottom', text: '' }
}

export function editError(edit: ReelEdit, media: ReelMedia[]) {
  const { shots, captions } = edit
  if (!shots.length) return t('편집할 영상을 추가하세요.', 'Add a clip to start editing.')
  if (shots.some((shot) => !validRange(shot, media.find((m) => m.id === shot.mediaId)?.durationMs ?? 0)))
    return t(
      '각 구간은 원본 안에서 0.5초 이상, 90초 이하로 지정하세요.',
      'Each clip must be 0.5–90 seconds within its source.',
    )
  const total = totalMs(shots)
  if (shots.length > maxShots || total > maxEditMs)
    return t('클립은 8개, 합계 90초까지 담을 수 있습니다.', 'Use up to 8 clips and 90 seconds in total.')
  for (const [index, caption] of captions.entries()) {
    if (!caption.text.trim() || caption.text.length > maxCaption)
      return t(`자막 ${index + 1}의 내용을 확인하세요.`, `Check the text in caption ${index + 1}.`)
    if (
      !Number.isSafeInteger(caption.startMs) ||
      !Number.isSafeInteger(caption.endMs) ||
      caption.startMs < (captions[index - 1]?.endMs ?? 0) ||
      caption.endMs > total ||
      lengthMs(caption) < 100
    )
      return t(
        '자막은 영상 안에서 순서대로 0.1초 이상, 겹치지 않게 설정하세요.',
        'Use ordered, non-overlapping captions at least 0.1 seconds long within the video.',
      )
  }
  return ''
}
