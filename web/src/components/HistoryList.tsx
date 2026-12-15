import { useState } from 'react'
import { ACTION_LABEL, STATUS_LABEL, brandModel, formatDate } from '../lib/format'
import { useDebounced, usePaged } from '../lib/paging'
import type { HistoryRow } from '../lib/types'
import { Pagination } from './Pagination'
import { SearchBox } from './SearchBox'

function place(loc: { code: string } | null, ws: { label: string } | null): string | null {
  if (!loc) return null
  return ws ? `${loc.code} – ${ws.label}` : `${loc.code} stock`
}

/**
 * Newest-first history, for one item or for everything, 10 records per page.
 * `searchable` adds the search bar and action filter (Item History page) and frames the list
 * in a card; without it the list sits inside whatever holds it (e.g. a modal).
 */
export function HistoryList({ itemId, searchable }: { itemId?: string; searchable?: boolean }) {
  const [text, setText] = useState('')
  const [action, setAction] = useState('')
  const search = useDebounced(text.trim())
  const { data, error, loading, page, setPage } = usePaged<HistoryRow>('history.list', {
    item_id: itemId ?? null, search, action,
  })
  const filtered = Boolean(search || action)
  const rows = data?.rows ?? []

  const list = (
    <>
      {error && <p className="py-2 text-red-700">{error}</p>}
      {!data && !error && <p className="py-2 text-muted">Loading…</p>}
      {data && rows.length === 0 && (
        <p className="py-2 text-muted">
          {filtered ? 'No history records match your search. Try fewer words or clear the search.' : 'No history yet.'}
        </p>
      )}
      <ol className={`divide-y divide-line ${loading && data ? 'opacity-60' : ''}`}>
        {rows.map((h) => {
          const from = place(h.from_loc, h.from_ws)
          const to = place(h.to_loc, h.to_ws)
          const moved = from !== to
          return (
            <li key={h.id} className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[10rem_1fr]">
              <div className="text-xs text-muted">
                {formatDate(h.performed_at)}
                <div className="text-ink">{h.by?.full_name || 'Unknown user'}</div>
              </div>
              <div>
                <span className="font-medium">{ACTION_LABEL[h.action] ?? h.action}</span>
                {!itemId && h.item && (
                  <span> · {h.item.category?.name} {brandModel(h.item)}{' '}
                    <span className="serial text-muted">{h.item.serial_no ?? h.item.property_tag ?? ''}</span>
                  </span>
                )}
                <div className="text-muted">
                  {moved && from && to && <span>{from} → {to}. </span>}
                  {!from && to && <span>At {to}. </span>}
                  {h.old_status && h.new_status && h.old_status !== h.new_status && (
                    <span>{STATUS_LABEL[h.old_status]} → {STATUS_LABEL[h.new_status]}. </span>
                  )}
                  {h.old_quantity != null && h.new_quantity != null && h.old_quantity !== h.new_quantity && (
                    <span>Qty {h.old_quantity} → {h.new_quantity}. </span>
                  )}
                  {h.remarks && <span className="text-ink">“{h.remarks}”</span>}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </>
  )

  const pager = data && (
    <div className="-mx-4 border-t border-line">
      <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} noun="records" />
    </div>
  )

  if (!searchable) {
    return (
      <div>
        {list}
        {data && data.total > 0 && <div className="mt-1 border-t border-line"><Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} /></div>}
      </div>
    )
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <SearchBox value={text} onChange={setText}
          placeholder="Search item, ID, action, user, lab, date, remarks…" className="max-w-md" />
        <select className="input w-auto" value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action">
          <option value="">All actions</option>
          {Object.entries(ACTION_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>
      <div className="card px-4 py-1">
        {list}
        {pager}
      </div>
    </>
  )
}
