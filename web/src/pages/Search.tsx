import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../components/Layout'
import { Pagination } from '../components/Pagination'
import { StatusBadge } from '../components/StatusBadge'
import { brandModel, toKey, whereIs } from '../lib/format'
import { usePaged } from '../lib/paging'
import type { ItemFull, MissingRow } from '../lib/types'

/** One box: serial number or property tag → where the item is now. */
export function Search() {
  const [params, setParams] = useSearchParams()
  const [text, setText] = useState(params.get('q') ?? '')
  const key = toKey(params.get('q') ?? '')

  // update the URL a moment after typing stops, so results can be shared/bookmarked
  useEffect(() => {
    const t = setTimeout(() => setParams(text.trim() ? { q: text.trim() } : {}, { replace: true }), 300)
    return () => clearTimeout(t)
  }, [text, setParams])

  // exact matches first; each item comes with the open missing record it matches, if any
  const { data, error, page, setPage } = usePaged<ItemFull, { missing: Record<string, MissingRow> }>(
    'items.search', { q: key }, key.length >= 2)
  const results = data?.rows ?? null
  const missing = data?.missing ?? {}

  return (
    <div className="max-w-3xl">
      <PageHeader title="Search" />
      <input className="input py-2.5 text-base serial" autoFocus placeholder="Type a serial number or property tag"
        value={text} onChange={(e) => setText(e.target.value)} />
      <p className="mt-1.5 text-xs text-muted">Spaces, dashes and letter case are ignored: SN 111, sn-111 and SN111 are the same.</p>

      <div className="mt-5 space-y-2">
        {error && <p className="text-red-700">{error}</p>}
        {results?.length === 0 && <p className="text-muted">No item with that serial number or property tag is encoded.</p>}
        {results?.map((i) => {
          const m = missing[i.id]
          return (
            <div key={i.id} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{i.category?.name} · {brandModel(i)}</div>
                  <div className="serial text-muted">
                    {[i.serial_no && `SN ${i.serial_no}`, i.property_tag && `PT ${i.property_tag}`].filter(Boolean).join(' · ')}
                    {i.quantity > 1 && ` · qty ${i.quantity}`}
                  </div>
                </div>
                <StatusBadge status={i.status} />
              </div>
              <div className="mt-3 text-lg font-semibold text-brand">{whereIs(i)}</div>
              {i.remarks && <p className="text-muted">“{i.remarks}”</p>}
              {m && (
                <p className="mt-2 rounded-md bg-amber-50 px-3 py-1.5 text-amber-900">
                  On the missing list (last seen {[m.last_known_location, m.last_known_pc].filter(Boolean).join(' ') || 'unknown'}).{' '}
                  <Link to="/missing?filter=suggested" className="underline">Confirm it there</Link>
                </p>
              )}
              <div className="mt-3 flex gap-2">
                {i.workstation_id && i.location && (
                  <Link className="btn btn-sm" to={`/labs/${i.location.code}?pc=${i.workstation_id}`}>Open PC</Link>
                )}
                <Link className="btn btn-sm" to={`/history?item=${i.id}`}>History</Link>
              </div>
            </div>
          )
        })}
        {data && data.total > 0 && (
          <div className="card"><Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} noun="items" /></div>
        )}
      </div>
    </div>
  )
}
