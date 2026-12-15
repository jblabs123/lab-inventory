import { useEffect, useState, type FormEvent } from 'react'
import { blank, brandModel, friendlyError, whereIs } from '../lib/format'
import { findExisting, missingNotice } from '../lib/queries'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { ITEM_SELECT, type ItemFull, type StockStatus } from '../lib/types'
import { Modal } from './Modal'

interface Props {
  oldItem: ItemFull
  pcLabel: string
  onClose: () => void
  onDone: () => void
}

const OLD_STATUS: { value: StockStatus; label: string; hint: string }[] = [
  { value: 'good', label: 'Good', hint: 'Works, kept as a spare' },
  { value: 'defective', label: 'Defective', hint: 'Broken or not working' },
  { value: 'returned', label: 'Returned', hint: 'Given back to supplier / owner' },
]

export function ReplaceDialog({ oldItem, pcLabel, onClose, onDone }: Props) {
  const toast = useToast()
  const [oldStatus, setOldStatus] = useState<StockStatus>('defective')
  const [remarks, setRemarks] = useState('')
  const [tab, setTab] = useState<'stock' | 'new'>('stock')
  const [stock, setStock] = useState<ItemFull[] | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [stockFilter, setStockFilter] = useState('')
  const [fresh, setFresh] = useState({ brand: '', model: '', serial_no: '', property_tag: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const category = oldItem.category?.name ?? 'part'

  useEffect(() => {
    supabase.from('items').select(ITEM_SELECT)
      .is('workstation_id', null).eq('status', 'good')
      .eq('category_id', oldItem.category_id).gte('quantity', 1)
      .order('brand').limit(500)
      .then(({ data }) => {
        const rows = (data ?? []) as ItemFull[]
        setStock(rows)
        if (rows.length === 0) setTab('new')
      })
  }, [oldItem.category_id])

  const visibleStock = (stock ?? []).filter((s) => {
    const q = stockFilter.trim().toLowerCase()
    if (!q) return true
    return [s.brand, s.model, s.serial_no, s.property_tag, s.description]
      .some((f) => f?.toLowerCase().includes(q))
  })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (tab === 'stock' && !pick) { setError('Choose a replacement from the stock list.'); return }
    if (tab === 'new' && !Object.values(fresh).some((v) => v.trim())) {
      setError('Type the details of the new part.'); return
    }
    setBusy(true)
    const { data, error: rpcError } = await supabase.rpc('replace_item', {
      p_old_item_id: oldItem.id,
      p_old_item_status: oldStatus,
      p_new_item_id: tab === 'stock' ? pick : null,
      p_new_item: tab === 'new'
        ? Object.fromEntries(Object.entries(fresh).map(([k, v]) => [k, blank(v) ?? '']))
        : null,
      p_remarks: blank(remarks),
    })
    setBusy(false)
    if (rpcError) {
      let msg = friendlyError(rpcError)
      if (rpcError.code === '23505' && tab === 'new') {
        const other = await findExisting(blank(fresh.serial_no), blank(fresh.property_tag))
        if (other) msg += ` It is already in ${whereIs(other)}.`
      }
      setError(msg)
      return
    }
    toast('success', `${category} on ${pcLabel} replaced. The old one is in office stock as ${oldStatus}.`)
    const notice = await missingNotice(data as string)
    if (notice) toast('notice', notice)
    onDone()
  }

  return (
    <Modal title={`Replace ${category} · ${pcLabel}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-5">
        <section>
          <h3 className="mb-1 font-semibold">1. The part being removed</h3>
          <p className="mb-2 text-muted">
            {brandModel(oldItem)} · <span className="serial">{oldItem.serial_no ?? oldItem.property_tag ?? 'no serial'}</span>
          </p>
          <div className="grid grid-cols-3 gap-2">
            {OLD_STATUS.map((s) => (
              <label key={s.value}
                className={`cursor-pointer rounded-md border px-3 py-2 ${oldStatus === s.value ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                <input type="radio" name="old_status" className="sr-only" value={s.value}
                  checked={oldStatus === s.value} onChange={() => setOldStatus(s.value)} />
                <span className="block font-medium">{s.label}</span>
                <span className="block text-xs text-muted">{s.hint}</span>
              </label>
            ))}
          </div>
          <label className="label mt-3" htmlFor="rep-remarks">Remark</label>
          <input id="rep-remarks" className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)}
            placeholder="e.g. left click not working" />
        </section>

        <section>
          <h3 className="mb-2 font-semibold">2. The replacement</h3>
          <div className="mb-3 inline-flex rounded-md border border-line p-0.5">
            {(['stock', 'new'] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)}
                className={`rounded px-3 py-1 text-sm ${tab === t ? 'bg-brand text-white' : 'text-muted hover:text-ink'}`}>
                {t === 'stock' ? `Pick from stock${stock ? ` (${stock.length})` : ''}` : 'Encode new'}
              </button>
            ))}
          </div>

          {tab === 'stock' ? (
            stock === null ? <p className="text-muted">Loading stock…</p>
            : stock.length === 0 ? <p className="text-muted">No Good {category} in stock. Use Encode new.</p>
            : (
              <>
                <input className="input mb-2" placeholder="Filter by brand, model, serial…"
                  value={stockFilter} onChange={(e) => setStockFilter(e.target.value)} />
                <div className="max-h-64 overflow-y-auto rounded-md border border-line">
                  {visibleStock.map((s) => (
                    <label key={s.id}
                      className={`flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2 last:border-b-0 ${pick === s.id ? 'bg-brand-soft' : 'hover:bg-paper'}`}>
                      <input type="radio" name="pick" checked={pick === s.id} onChange={() => setPick(s.id)} />
                      <span className="flex-1">
                        <span className="font-medium">{brandModel(s)}</span>
                        {s.description && <span className="text-muted"> · {s.description}</span>}
                        <span className="serial block text-muted">
                          {[s.serial_no && `SN ${s.serial_no}`, s.property_tag && `PT ${s.property_tag}`].filter(Boolean).join(' · ') || 'no serial'}
                        </span>
                      </span>
                      {s.quantity > 1 && <span className="text-xs text-muted">{s.quantity} in stock · takes 1</span>}
                      <span className="text-xs text-muted">{s.location?.code}</span>
                    </label>
                  ))}
                  {visibleStock.length === 0 && <p className="px-3 py-2 text-muted">Nothing matches.</p>}
                </div>
              </>
            )
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {([['brand', 'Brand'], ['model', 'Model'], ['serial_no', 'Serial no.'], ['property_tag', 'Property tag']] as const)
                .map(([k, label]) => (
                  <div key={k}>
                    <label className="label" htmlFor={`new-${k}`}>{label}</label>
                    <input id={`new-${k}`} className={`input ${k === 'serial_no' || k === 'property_tag' ? 'serial' : ''}`}
                      value={fresh[k]} onChange={(e) => setFresh({ ...fresh, [k]: e.target.value })} />
                  </div>
                ))}
            </div>
          )}
        </section>

        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-red-800">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Replacing…' : 'Replace'}</button>
        </div>
      </form>
    </Modal>
  )
}
