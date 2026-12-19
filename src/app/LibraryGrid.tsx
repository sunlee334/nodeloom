import { useEffect, useState } from 'react'
import type { Asset } from '../../shared/model'
import { msg } from '../api'
import { t } from '../../shared/i18n'
import { serverMessage } from '../serverMessage'

type Page = { items: Asset[]; total: number; next?: string }
type Request = { query: string; cursor?: string }

export function useLibrary(assets: Asset[], paged: boolean, search: string, filter: string) {
  const query = new URLSearchParams({ search, filter }).toString()
  const [result, setResult] = useState<Page & { query: string }>()
  const [request, setRequest] = useState<Request>()
  const [error, setError] = useState('')
  const current = result?.query === query ? result : undefined
  const term = search.trim().toLowerCase()
  function matches(a: Asset) {
    return (
      (filter === 'all' ||
        (filter === 'favorites' && a.favorite) ||
        (filter === 'generated' && a.model && !a.sample) ||
        (filter === 'samples' && a.sample)) &&
      [a.name, a.folder, ...a.tags].join(' ').toLowerCase().includes(term)
    )
  }

  useEffect(() => {
    setError('')
    setResult(undefined)
    if (paged) setRequest({ query })
  }, [query, paged])

  useEffect(() => {
    if (!paged || request?.query !== query) return
    const controller = new AbortController()
    const { signal } = controller
    const { cursor } = request
    async function load() {
      const params = new URLSearchParams(query)
      if (cursor) params.set('cursor', cursor)
      const response = await fetch('/api/library?' + params, { signal })
      const body = await response.json()
      if (!response.ok)
        throw new Error(
          body?.error
            ? serverMessage(body.error)
            : t('이미지를 불러올 수 없습니다.', 'Could not load images.'),
        )
      const page: Page = body
      if (signal.aborted) return
      setResult((previous) => ({
        ...page,
        query,
        items: cursor && previous ? previous.items.concat(page.items) : page.items,
      }))
      setRequest(undefined)
    }
    load().catch((reason) => {
      if (signal.aborted) return
      setError(msg(reason))
      setRequest(undefined)
    })
    return () => controller.abort()
  }, [request, paged, query])

  function more() {
    setError('')
    setRequest({ query, cursor: current?.next })
  }

  // Reflect edits in the loaded pages without resetting the current scroll position.
  function replace(asset: Asset) {
    setResult((page) => {
      if (page?.query !== query || !page.items.some((a) => a.id === asset.id)) return page
      if (!matches(asset))
        return { ...page, total: page.total - 1, items: page.items.filter((a) => a.id !== asset.id) }
      return { ...page, items: page.items.map((a) => (a.id === asset.id ? asset : a)) }
    })
  }
  return {
    items: paged ? (current?.items ?? []) : assets.filter(matches),
    total: current?.total,
    loading: paged && !error && (!current || !!request),
    onEnd: current?.next && !request && !error ? more : undefined,
    retry: more,
    error,
    replace,
    query,
  }
}
