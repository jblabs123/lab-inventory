import {
  createColumnHelper, flexRender, getCoreRowModel, useReactTable, type SortingState,
} from '@tanstack/react-table'
import { useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { HistoryList } from '../components/HistoryList'
import { ItemForm } from '../components/ItemForm'
import { PageHeader } from '../components/Layout'
import { Modal } from '../components/Modal'
import { Pagination } from '../components/Pagination'
import { StatusBadge } from '../components/StatusBadge'
import { api } from '../lib/api'
import { friendlyError } from '../lib/format'
import { useDebounced, usePaged } from '../lib/paging'
import { useRefData } from '../lib/refdata'
import { useToast } from '../lib/toast'
import type { ItemFull } from '../lib/types'

const col = createColumnHelper<ItemFull>()

type Dialog = { kind: 'add' } | { kind: 'edit'; item: ItemFull } | { kind: 'history'; item: ItemFull } | { kind: 'category' }

export function OfficeStock() {
  const { categories } = useRefData()
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const category = params.get('category') ?? ''
  const [search, setSearch] = useState('')
  const [sorting, setSorting] = useState<SortingState>([])
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const debounced = useDebounced(search.trim())

  // search, filters and sort run on the server over all stock records; one page comes back
  const sort = sorting[0] ? { id: sorting[0].id, desc: sorting[0].desc } : null
  const { data, error, loading, page, setPage, reload } = usePaged<ItemFull>('items.stock', {
    search: debounced, status, category_id: category ? Number(category) : null, sort,
  })

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value); else next.delete(key)
    setParams(next, { replace: true })
  }

  const columns = useMemo(() => [
    col.accessor((r) => r.category?.name ?? '', { id: 'category', header: 'Category' }),
    col.accessor((r) => [r.brand, r.model].filter(Boolean).join(' '), {
      id: 'brand', header: 'Brand / model',
      cell: (c) => (
        <>
          {c.getValue() || '—'}
          {c.row.original.description && <div className="text-xs text-muted">{c.row.original.description}</div>}
        </>
      ),
    }),
    col.accessor('serial_no', { header: 'Serial no.', cell: (c) => <span className="serial">{c.getValue() ?? '—'}</span> }),
    col.accessor('property_tag', { header: 'Property tag', cell: (c) => <span className="serial">{c.getValue() ?? '—'}</span> }),
    col.accessor('quantity', { header: 'Qty', cell: (c) => <span className="tabular-nums">{c.getValue()}</span> }),
    col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
    col.accessor((r) => r.location?.code ?? '', { id: 'location', header: 'Location' }),
    col.accessor('remarks', { header: 'Remarks', cell: (c) => <span className="text-muted">{c.getValue()}</span> }),
    col.display({
      id: 'actions',
      cell: (c) => (
        <div className="flex justify-end gap-1">
          <button className="btn btn-sm" onClick={() => setDialog({ kind: 'edit', item: c.row.original })}>Edit</button>
          <button className="btn btn-sm" onClick={() => setDialog({ kind: 'history', item: c.row.original })}>History</button>
        </div>
      ),
    }),
  ], [])

  const table = useReactTable({
    data: data?.rows ?? [], columns,
    state: { sorting },
    onSortingChange: setSorting,
    manualSorting: true,
    manualFiltering: true,
    manualPagination: true,
    getCoreRowModel: getCoreRowModel(),
  })

  const saved = () => { setDialog(null); reload() }
  const shown = table.getRowModel().rows

  return (
    <div>
      <PageHeader title="Office Stock">
        <button className="btn" onClick={() => setDialog({ kind: 'category' })}>New category</button>
        <button className="btn btn-primary" onClick={() => setDialog({ kind: 'add' })}>Add item</button>
      </PageHeader>

      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="Search brand, model, serial, tag…"
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input w-auto" value={category} onChange={(e) => setFilter('category', e.target.value)}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input w-auto" value={status} onChange={(e) => setFilter('status', e.target.value)}>
          <option value="">All statuses</option>
          <option value="good">Good</option>
          <option value="defective">Defective</option>
          <option value="returned">Returned</option>
        </select>
      </div>

      {error && <p className="text-red-700">{error}</p>}
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => (
                  <th key={h.id} className="th">
                    {h.column.getCanSort() ? (
                      <button className="hover:text-ink" onClick={h.column.getToggleSortingHandler()}>
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {{ asc: ' ↑', desc: ' ↓' }[h.column.getIsSorted() as string] ?? ''}
                      </button>
                    ) : flexRender(h.column.columnDef.header, h.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody className={loading && data ? 'opacity-60' : ''}>
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-paper/60">
                {r.getVisibleCells().map((c) => (
                  <td key={c.id} className="td">{flexRender(c.column.columnDef.cell, c.getContext())}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {data === null && !error && <p className="p-4 text-muted">Loading…</p>}
        {data && shown.length === 0 && <p className="p-4 text-muted">No items match.</p>}
        {data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} noun="stock records" />}
      </div>

      {dialog?.kind === 'add' && (
        <Modal title="Add item to stock" onClose={() => setDialog(null)}>
          <ItemForm mode="stock" onSaved={saved} />
        </Modal>
      )}
      {dialog?.kind === 'edit' && (
        <Modal title={`Edit ${dialog.item.category?.name ?? 'item'}`} onClose={() => setDialog(null)}>
          <ItemForm mode="edit" item={dialog.item} onSaved={saved} />
        </Modal>
      )}
      {dialog?.kind === 'history' && (
        <Modal title={`History · ${dialog.item.category?.name} ${dialog.item.serial_no ?? dialog.item.property_tag ?? ''}`}
          onClose={() => setDialog(null)} wide>
          <HistoryList itemId={dialog.item.id} />
        </Modal>
      )}
      {dialog?.kind === 'category' && <NewCategory onClose={() => setDialog(null)} />}
    </div>
  )
}

function NewCategory({ onClose }: { onClose: () => void }) {
  const { reload } = useRefData()
  const toast = useToast()
  const [name, setName] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    try {
      await api('category.create', { name: name.trim() })
    } catch (err) {
      toast('error', friendlyError(err))
      return
    }
    await reload()
    toast('success', `Category “${name.trim()}” added.`)
    onClose()
  }
  return (
    <Modal title="New category" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="label" htmlFor="cat-name">Name</label>
          <input id="cat-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
            placeholder="e.g. UPS, Printer, Headset" />
        </div>
        <div className="flex justify-end"><button className="btn btn-primary">Add category</button></div>
      </form>
    </Modal>
  )
}
