import { useEffect, useRef, useState } from 'react'
import type { Asset } from '../../shared/model'
import { msg } from '../api'
import { t } from '../../shared/i18n'
import { libraryText } from '../../shared/search'
import { request as requestApi } from '../http'

type Page = { items: Asset[]; total: number; next?: string }
type Request = { query: string; cursor?: string }

function libraryFilter(term: string, filter: string) {
  return (a: Asset) => {
    return (
      (filter === 'all' ||
        (filter === 'favorites' && a.favorite) ||
        (filter === 'generated' && a.model && !a.sample) ||
        (filter === 'samples' && a.sample)) &&
      libraryText(a).includes(term)
    )
  }
}

export function useLibrary(assets: Asset[], paged: boolean, search: string, filter: string) {
  const keyword = search.trim().normalize()
  const query = new URLSearchParams({ search: keyword, filter }).toString()
  const matches = libraryFilter(keyword.toLowerCase(), filter)
  const [result, setResult] = useState<Page & { query: string; matches: typeof matches }>()
  const revision = useRef(0)
  const [request, setRequest] = useState<Request>()
  const [error, setError] = useState('')
  const current = result?.query === query ? result : undefined

  useEffect(() => {
    if (current) return
    setError('')
    setResult(undefined)
    if (paged) setRequest({ query })
  }, [query, paged, current])

  useEffect(() => {
    if (!paged || request?.query !== query) return
    const controller = new AbortController()
    const { signal } = controller
    const { cursor } = request
    async function load() {
      const start = revision.current
      const params = new URLSearchParams(query)
      if (cursor) params.set('cursor', cursor)
      const fallback = t('이미지를 불러올 수 없습니다.', 'Could not load images.')
      const page = await requestApi<Page>('library?' + params, { signal, fallback })
      if (signal.aborted) return
      if (start !== revision.current) {
        setRequest({ query, cursor })
        return
      }
      if (!Array.isArray(page?.items)) throw new Error(fallback)
      setResult((previous) => ({
        ...page,
        query,
        matches,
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
    revision.current++
    setResult((page) => {
      if (!page) return page
      const matchesPage = page.matches(asset)
      const loaded = page.items.some((a) => a.id === asset.id)
      if (!loaded) return matchesPage ? undefined : page
      if (!matchesPage)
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
