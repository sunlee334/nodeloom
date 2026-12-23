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
import { json, request as requestApi } from '../http'

const base = 'reels'
export const fileUrl = (media: ReelMedia) => '/api/' + base + '/media/' + encodeURIComponent(media.id)

async function request<T>(path: string, signal: AbortSignal, data?: FormData | object): Promise<T> {
  const fallback = t('릴스 스튜디오 응답을 확인할 수 없습니다.', 'Could not read the Reels studio response.')
  const init = data instanceof FormData ? { method: 'POST', body: data } : data ? json('POST', data) : {}
  const result = await requestApi<T | null>(base + path, { ...init, signal, fallback })
  if (!result) throw new Error(fallback)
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
