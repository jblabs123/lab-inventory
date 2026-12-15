import { zodResolver } from '@hookform/resolvers/zod'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { PageHeader } from '../components/Layout'
import { Modal } from '../components/Modal'
import { blank, brandModel, friendlyError } from '../lib/format'
import { fetchAll } from '../lib/queries'
import { useRefData } from '../lib/refdata'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import type { MissingRow } from '../lib/types'

const FILTERS = [
  { key: 'open', label: 'Open' },
  { key: 'suggested', label: 'Has a suggestion' },
  { key: 'found', label: 'Found' },
  { key: 'all', label: 'All' },
] as const
type FilterKey = (typeof FILTERS)[number]['key']

type Dialog = { kind: 'add' } | { kind: 'edit'; row: MissingRow } | { kind: 'confirm'; row: MissingRow }

export function MissingItems() {
  const [params, setParams] = useSearchParams()
  const filter = (params.get('filter') ?? 'open') as FilterKey
  const [rows, setRows] = useState<MissingRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await fetchAll<MissingRow>((from, to) =>
        supabase.from('missing_items_view').select('*').order('created_at', { ascending: false }).range(from, to)))
    } catch (e) { setError(friendlyError(e)) }
  }, [])
  useEffect(() => { void load() }, [load])

  const counts = useMemo(() => {
    const r = rows ?? []
    return {
      open: r.filter((x) => x.status === 'missing').length,
      suggested: r.filter((x) => x.status === 'missing' && x.match_item_id).length,
      found: r.filter((x) => x.status === 'found').length,
      all: r.length,
    }
  }, [rows])

  const shown = (rows ?? []).filter((r) => {
    if (filter === 'open' && r.status !== 'missing') return false
    if (filter === 'suggested' && !(r.status === 'missing' && r.match_item_id)) return false
    if (filter === 'found' && r.status !== 'found') return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return [r.serial_no, r.property_tag, r.brand, r.model, r.category_name, r.last_known_location, r.last_known_pc]
      .some((f) => f?.toLowerCase().includes(q))
  })

  const done = () => { setDialog(null); void load() }

  return (
    <div>
      <PageHeader title="Missing Items">
        <button className="btn btn-primary" onClick={() => setDialog({ kind: 'add' })}>Encode missing item</button>
      </PageHeader>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-line bg-white p-0.5">
          {FILTERS.map((f) => (
            <button key={f.key} onClick={() => setParams({ filter: f.key }, { replace: true })}
              className={`rounded px-3 py-1 ${filter === f.key ? 'bg-brand text-white' : 'text-muted hover:text-ink'}`}>
              {f.label} <span className="tabular-nums opacity-75">{rows ? counts[f.key] : ''}</span>
            </button>
          ))}
        </div>
        <input className="input max-w-xs" placeholder="Search serial, tag, lab…"
          value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {error && <p className="text-red-700">{error}</p>}
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">Item</th><th className="th">Serial no.</th><th className="th">Property tag</th>
              <th className="th">On the paper list</th><th className="th">Suggested remark</th><th className="th" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className={r.status === 'found' ? 'text-muted' : ''}>
                <td className="td">
                  <div className="font-medium">{r.category_name ?? '—'}</div>
                  <div className="text-xs text-muted">{brandModel(r)}</div>
                </td>
                <td className="td serial">{r.serial_no ?? '—'}</td>
                <td className="td serial">{r.property_tag ?? '—'}</td>
                <td className="td">
                  {[r.last_known_location, r.last_known_pc].filter(Boolean).join(' ') || '—'}
                  {r.inventory_year && <div className="text-xs text-muted">Inventory {r.inventory_year}</div>}
                </td>
                <td className="td">
                  {r.status === 'found' ? (
                    <><span className="font-medium text-emerald-800">Found.</span> {r.remarks}</>
                  ) : r.suggested_remark ? (
                    <>
                      <span className="font-medium text-amber-800">{r.suggested_remark}</span>
                      <div className="text-xs text-muted">matched by {r.matched_by}</div>
                    </>
                  ) : <span className="text-muted">Not in the system yet</span>}
                </td>
                <td className="td whitespace-nowrap text-right">
                  {r.status === 'missing' && (
                    <div className="flex justify-end gap-1">
                      {r.match_item_id && (
                        <button className="btn btn-sm btn-primary" onClick={() => setDialog({ kind: 'confirm', row: r })}>
                          Confirm found
                        </button>
                      )}
                      <button className="btn btn-sm" onClick={() => setDialog({ kind: 'edit', row: r })}>Edit</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows === null && !error && <p className="p-4 text-muted">Loading…</p>}
        {rows && shown.length === 0 && <p className="p-4 text-muted">Nothing here.</p>}
      </div>

      {dialog?.kind === 'add' && (
        <Modal title="Encode missing item" onClose={done}><MissingForm onSaved={() => void load()} /></Modal>
      )}
      {dialog?.kind === 'edit' && (
        <Modal title="Edit missing record" onClose={() => setDialog(null)}><MissingForm row={dialog.row} onSaved={done} /></Modal>
      )}
      {dialog?.kind === 'confirm' && <ConfirmFound row={dialog.row} onClose={() => setDialog(null)} onDone={done} />}
    </div>
  )
}

const schema = z.object({
  category_id: z.number().int(),
  brand: z.string(), model: z.string(), description: z.string(),
  serial_no: z.string(), property_tag: z.string(),
  last_known_location_id: z.number().int(),
  last_known_pc: z.string(),
  inventory_year: z.number({ error: 'Enter a year' }).int().min(2000, 'Enter a year').max(2100, 'Enter a year'),
}).refine((v) => v.serial_no.trim() || v.property_tag.trim(), {
  path: ['serial_no'], message: 'Enter a serial number or a property tag.',
})
type Values = z.infer<typeof schema>

/** Add (keeps lab, year and category for fast entry of the next line) or edit. */
function MissingForm({ row, onSaved }: { row?: MissingRow; onSaved: () => void }) {
  const { categories, locations, locationByCode } = useRefData()
  const toast = useToast()
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, handleSubmit, reset, getValues, setFocus, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      category_id: row?.category_id ?? 0,
      brand: row?.brand ?? '', model: row?.model ?? '', description: row?.description ?? '',
      serial_no: row?.serial_no ?? '', property_tag: row?.property_tag ?? '',
      last_known_location_id: (row?.last_known_location && locationByCode(row.last_known_location)?.id) || 0,
      last_known_pc: row?.last_known_pc ?? '',
      inventory_year: row?.inventory_year ?? new Date().getFullYear() - 1,
    },
  })

  const onSubmit = async (v: Values) => {
    setServerError(null)
    const record = {
      category_id: v.category_id || null,
      brand: blank(v.brand), model: blank(v.model), description: blank(v.description),
      serial_no: blank(v.serial_no), property_tag: blank(v.property_tag),
      last_known_location_id: v.last_known_location_id || null,
      last_known_pc: blank(v.last_known_pc),
      inventory_year: v.inventory_year,
    }
    const { error } = row
      ? await supabase.from('missing_items').update(record).eq('id', row.id)
      : await supabase.from('missing_items').insert(record)
    if (error) { setServerError(friendlyError(error)); return }
    toast('success', row ? 'Missing record saved.' : 'Added to the missing list.')
    onSaved()
    if (!row) {
      const keep = getValues()
      reset({ ...keep, brand: '', model: '', description: '', serial_no: '', property_tag: '', last_known_pc: '' })
      setFocus('last_known_pc')
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-2 gap-x-4 gap-y-3">
      <div>
        <label className="label" htmlFor="m-loc">Lab on the paper list</label>
        <select id="m-loc" className="input" {...register('last_known_location_id', { setValueAs: Number })}>
          <option value={0}>—</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="m-pc">PC on the paper list</label>
        <input id="m-pc" className="input" placeholder="e.g. PC-05" {...register('last_known_pc')} />
      </div>
      <div>
        <label className="label" htmlFor="m-cat">Category</label>
        <select id="m-cat" className="input" {...register('category_id', { setValueAs: Number })}>
          <option value={0}>—</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="m-year">Inventory year</label>
        <input id="m-year" type="number" className="input" {...register('inventory_year', { valueAsNumber: true })} />
        {errors.inventory_year && <p className="field-error">{errors.inventory_year.message}</p>}
      </div>
      <div>
        <label className="label" htmlFor="m-brand">Brand</label>
        <input id="m-brand" className="input" {...register('brand')} />
      </div>
      <div>
        <label className="label" htmlFor="m-model">Model</label>
        <input id="m-model" className="input" {...register('model')} />
      </div>
      <div>
        <label className="label" htmlFor="m-serial">Serial no.</label>
        <input id="m-serial" className="input serial" {...register('serial_no')} />
        {errors.serial_no && <p className="field-error">{errors.serial_no.message}</p>}
      </div>
      <div>
        <label className="label" htmlFor="m-tag">Property tag</label>
        <input id="m-tag" className="input serial" {...register('property_tag')} />
      </div>
      {serverError && <p className="col-span-2 rounded-md bg-red-50 px-3 py-2 text-red-800">{serverError}</p>}
      <div className="col-span-2 flex items-center justify-between pt-1">
        <span className="text-xs text-muted">{row ? '' : 'Lab, category and year stay filled for the next line.'}</span>
        <button className="btn btn-primary" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  )
}

function ConfirmFound({ row, onClose, onDone }: { row: MissingRow; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [remark, setRemark] = useState(row.suggested_remark ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const { error: err } = await supabase.rpc('confirm_missing_found', {
      p_missing_id: row.id,
      p_remarks: blank(remark) === row.suggested_remark ? null : blank(remark),
    })
    setBusy(false)
    if (err) { setError(friendlyError(err)); return }
    toast('success', 'Marked as found.')
    onDone()
  }

  const pcLink = row.match_location ? `/search?q=${encodeURIComponent(row.serial_no ?? row.property_tag ?? '')}` : null

  return (
    <Modal title="Confirm found" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p>
          Paper list: <span className="serial">{row.serial_no ?? row.property_tag}</span> last seen in{' '}
          {[row.last_known_location, row.last_known_pc].filter(Boolean).join(' ') || 'unknown place'}.
        </p>
        <p>
          The system has it in <strong>{row.match_location}{row.match_pc ? ` – ${row.match_pc}` : ' stock'}</strong>{' '}
          (matched by {row.matched_by}). Check the sticker there before confirming.
          {pcLink && <> <Link className="text-brand underline" to={pcLink}>See the item</Link></>}
        </p>
        <div>
          <label className="label" htmlFor="cf-remark">Remark</label>
          <input id="cf-remark" className="input" value={remark} onChange={(e) => setRemark(e.target.value)} />
        </div>
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-red-800">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>Not there, keep open</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm found'}</button>
        </div>
      </form>
    </Modal>
  )
}
