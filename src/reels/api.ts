import { t } from '../../shared/i18n'
import {
  maxReelBytes,
  type ReelCatalog,
  type ReelDraft,
  type ReelEdit,
  type ReelMedia,
  type ReelPlan,
  type ReelRun,
} from '../../shared/reels'
import { serverMessage } from '../serverMessage'

const base = '/api/reels'
export const fileUrl = (media: ReelMedia) => base + '/media/' + encodeURIComponent(media.id)
async function request<T>(path: string, signal: AbortSignal, data?: FormData | object): Promise<T> {
  const response = await fetch(base + path, {
    signal,
    ...(data
      ? {
          method: 'POST',
          ...(data instanceof FormData
            ? { body: data }
            : {
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
              }),
        }
      : {}),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result)
    throw new Error(
      result?.error
        ? serverMessage(result.error)
        : t('릴스 스튜디오 응답을 확인할 수 없습니다.', 'Could not read the Reels studio response.'),
    )
  return result
}

export const reels = {
  catalog: (signal: AbortSignal) => request<ReelCatalog>('', signal),
  upload: (kind: 'video' | 'music', file: File, signal: AbortSignal) => {
    if (file.size > maxReelBytes || file.size === 0)
      throw new Error(
        t('비어 있지 않은 200MB 이하의 파일을 선택하세요.', 'Choose a non-empty file up to 200 MB.'),
      )
    const data = new FormData()
    data.append('kind', kind)
    data.append('file', file)
    return request<ReelMedia>('/media', signal, data)
  },
  review: (draft: ReelDraft, signal: AbortSignal) => request<ReelPlan>('/plans', signal, draft),
  approve: (plan: ReelPlan, signal: AbortSignal) =>
    request<ReelRun>('/plans/' + encodeURIComponent(plan.id) + '/approve', signal, { approved: true }),
  refresh: (run: ReelRun, signal: AbortSignal) =>
    request<ReelRun>('/runs/' + encodeURIComponent(run.id) + '/refresh', signal, {}),
  render: (edit: ReelEdit, signal: AbortSignal) => request<ReelMedia>('/export', signal, edit),
}
