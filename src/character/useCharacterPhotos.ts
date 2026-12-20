import { useEffect, useState } from 'react'
import { t } from '../../shared/i18n'
import type { CharacterPhoto } from '../../shared/model'
import { api, msg } from '../api'

type Result = { key: string } & ({ photos: CharacterPhoto[] } | { error: string })

export function useCharacterPhotos(ids: string[]) {
  const key = JSON.stringify(ids)
  const [result, setResult] = useState<Result>()
  const current = result?.key === key ? result : undefined

  useEffect(() => {
    if (current || key === '[]') return
    const controller = new AbortController()
    const { signal } = controller
    const selected: string[] = JSON.parse(key)
    api
      .characterPhotos(selected, signal)
      .then((photos) => {
        if (signal.aborted) return
        if (
          photos.length !== selected.length ||
          photos.some(
            (photo, i) => photo.id !== selected[i] || !photo.hash || !(photo.width > 0 && photo.height > 0),
          )
        )
          throw new Error(
            t('선택한 사진 정보를 확인할 수 없습니다.', 'Could not verify the selected photos.'),
          )
        setResult({ key, photos })
      })
      .catch((reason) => {
        if (!signal.aborted) setResult({ key, error: msg(reason) })
      })
    return () => controller.abort()
  }, [key, current])

  if (!ids.length) return {}
  if (!current) return { issue: t('사진 확인 중…', 'Checking photos…') }
  if ('error' in current) return { issue: current.error, retry: () => setResult(undefined) }
  const hashes = current.photos.map((photo) => photo.hash)
  if (new Set(hashes).size !== ids.length)
    return { issue: t('서로 다른 사진을 선택하세요.', 'Choose different photos for each input.') }
  return { photos: current.photos }
}
