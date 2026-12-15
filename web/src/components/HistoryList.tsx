import { useCallback, useEffect, useState } from 'react'
import { ACTION_LABEL, STATUS_LABEL, brandModel, formatDate } from '../lib/format'
import { supabase } from '../lib/supabase'
import { HISTORY_SELECT, type HistoryRow } from '../lib/types'

const PAGE = 50

function place(loc: { code: string } | null, ws: { label: string } | null): string | null {
  if (!loc) return null
  return ws ? `${loc.code} – ${ws.label}` : `${loc.code} stock`
}

/** Newest-first history, for one item or for everything. */
export function HistoryList({ itemId }: { itemId?: string }) {
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (offset: number) => {
    setLoading(true)
    let q = supabase.from('item_history').select(HISTORY_SELECT)
      .order('performed_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + PAGE - 1)
    if (itemId) q = q.eq('item_id', itemId)
    const { data, error: err } = await q
    setLoading(false)
    if (err) { setError(err.message); return }
    const page = (data ?? []) as unknown as HistoryRow[]
    setRows((r) => (offset === 0 ? page : [...r, ...page]))
    setDone(page.length < PAGE)
  }, [itemId])

  useEffect(() => { void load(0) }, [load])

  if (error) return <p className="text-red-700">{error}</p>
  if (!loading && rows.length === 0) return <p className="text-muted">No history yet.</p>

  return (
    <div>
      <ol className="divide-y divide-line">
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
      {loading && <p className="py-2 text-muted">Loading…</p>}
      {!loading && !done && (
        <button className="btn mt-3" onClick={() => void load(rows.length)}>Load older</button>
      )}
    </div>
  )
}
