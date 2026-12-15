import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { HistoryList } from '../components/HistoryList'
import { PageHeader } from '../components/Layout'
import { StatusBadge } from '../components/StatusBadge'
import { brandModel, whereIs } from '../lib/format'
import { supabase } from '../lib/supabase'
import { ITEM_SELECT, type ItemFull } from '../lib/types'

export function History() {
  const [params] = useSearchParams()
  const itemId = params.get('item') ?? undefined
  const [item, setItem] = useState<ItemFull | null>(null)

  useEffect(() => {
    setItem(null)
    if (!itemId) return
    supabase.from('items').select(ITEM_SELECT).eq('id', itemId).maybeSingle()
      .then(({ data }) => setItem(data as ItemFull | null))
  }, [itemId])

  return (
    <div className="max-w-4xl">
      <PageHeader title="Item History">
        {itemId && <Link to="/history" className="btn">Show all items</Link>}
      </PageHeader>
      {item && (
        <div className="card mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-3">
          <span className="font-medium">{item.category?.name} · {brandModel(item)}</span>
          <span className="serial text-muted">
            {[item.serial_no && `SN ${item.serial_no}`, item.property_tag && `PT ${item.property_tag}`].filter(Boolean).join(' · ')}
          </span>
          <span>Now: {whereIs(item)}</span>
          <StatusBadge status={item.status} />
        </div>
      )}
      <div className="card px-4 py-1">
        <HistoryList key={itemId ?? 'all'} itemId={itemId} />
      </div>
    </div>
  )
}
