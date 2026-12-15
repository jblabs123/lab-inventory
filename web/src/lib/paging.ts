import { useEffect, useState } from 'react'
import { api } from './api'
import { friendlyError } from './format'

export const PAGE_SIZE = 10

/** One page of records as the backend returns it. */
export interface Page<T> {
  rows: T[]
  total: number
  page: number
  pageSize: number
  pages: number
}

/** The value, once it has stopped changing for `ms` (for search boxes). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [out, setOut] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return out
}

/**
 * Loads one page of a list action from the backend. Filtering, searching and sorting happen
 * on the server over all records; only the current page is downloaded.
 * Any change to `params` (a new search, filter or sort) goes back to page 1.
 */
export function usePaged<T, Extra extends object = object>(action: string, params: object, enabled = true) {
  const key = JSON.stringify(params)
  const [page, setPage] = useState(1)
  const [pageKey, setPageKey] = useState(key)
  if (pageKey !== key) {
    setPageKey(key)
    setPage(1)
  }
  const [data, setData] = useState<(Page<T> & Extra) | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let stale = false
    setLoading(true)
    api<Page<T> & Extra>(action, { ...(JSON.parse(key) as object), page, pageSize: PAGE_SIZE })
      .then((d) => { if (!stale) { setData(d); setError(null) } })
      .catch((e: unknown) => { if (!stale) setError(friendlyError(e)) })
      .finally(() => { if (!stale) setLoading(false) })
    return () => { stale = true }
  }, [action, key, page, tick, enabled])

  return {
    data: enabled ? data : null,
    error,
    loading,
    /** The page shown (the server moves a page past the end back to the last page). */
    page: data?.page ?? page,
    setPage,
    reload: () => setTick((t) => t + 1),
  }
}
