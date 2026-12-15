import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { HistoryList } from '../components/HistoryList'
import { ItemForm } from '../components/ItemForm'
import { PageHeader } from '../components/Layout'
import { Modal } from '../components/Modal'
import { ReplaceDialog } from '../components/ReplaceDialog'
import { api } from '../lib/api'
import { friendlyError } from '../lib/format'
import { useRefData } from '../lib/refdata'
import type { ItemFull, WorkstationPart } from '../lib/types'

interface Pc {
  id: string
  label: string
  isInstructor: boolean
  pcNumber: number | null
  parts: WorkstationPart[]
}

function groupPcs(rows: WorkstationPart[]): Pc[] {
  const map = new Map<string, Pc>()
  for (const r of rows) {
    let pc = map.get(r.workstation_id)
    if (!pc) {
      pc = { id: r.workstation_id, label: r.label, isInstructor: r.is_instructor, pcNumber: r.pc_number, parts: [] }
      map.set(r.workstation_id, pc)
    }
    pc.parts.push(r)
  }
  return [...map.values()].sort((a, b) =>
    Number(a.isInstructor) - Number(b.isInstructor) || (a.pcNumber ?? 0) - (b.pcNumber ?? 0))
}

export function Laboratories() {
  const { lab } = useParams()
  const { labs, loaded, error: refError } = useRefData()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<WorkstationPart[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const openPcId = params.get('pc')

  const load = useCallback(async () => {
    if (!lab) return
    try {
      setRows(await api<WorkstationPart[]>('lab.parts', { lab }))
    } catch (e) {
      setError(friendlyError(e))
    }
  }, [lab])

  useEffect(() => { setRows(null); void load() }, [load])

  const pcs = useMemo(() => groupPcs(rows ?? []), [rows])
  const openPc = pcs.find((p) => p.id === openPcId)

  if (!loaded) return <p className="text-muted">Loading…</p>
  if (refError || labs.length === 0) {
    return (
      <div>
        <PageHeader title="Laboratories" />
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          {refError
            ? `Could not load the laboratories: ${refError}`
            : 'No laboratories found: the "locations" sheet has no rows with type "laboratory". In the Apps Script editor run seedDefaults (new, empty system) or migrateFromSupabase (copy old data), then reload this page.'}
        </p>
      </div>
    )
  }
  if (!lab || !labs.some((l) => l.code === lab)) {
    return <Navigate to={`/labs/${labs[0]?.code ?? ''}`} replace />
  }

  const encoded = pcs.reduce((n, p) => n + p.parts.filter((x) => x.item_id).length, 0)
  const total = pcs.reduce((n, p) => n + p.parts.length, 0)
  const incomplete = pcs.filter((p) => p.parts.some((x) => !x.item_id)).length

  return (
    <div>
      <PageHeader title="Laboratories" />
      <div className="mb-4 flex gap-1 border-b border-line">
        {labs.map((l) => (
          <Link key={l.id} to={`/labs/${l.code}`}
            className={`-mb-px border-b-2 px-4 py-2 font-medium ${l.code === lab ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}>
            {l.code}
          </Link>
        ))}
      </div>

      {error && <p className="text-red-700">{error}</p>}
      {rows && (
        <p className="mb-3 text-muted">
          {encoded} of {total} parts encoded
          {incomplete > 0 && <> · <span className="text-amber-800">{incomplete} PCs with missing parts</span></>}
        </p>
      )}

      <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
        {rows === null && !error && <p className="text-muted">Loading…</p>}
        {pcs.map((pc) => {
          const have = pc.parts.filter((p) => p.item_id).length
          const complete = have === pc.parts.length
          return (
            <button key={pc.id} onClick={() => setParams({ pc: pc.id })}
              className={`rounded-lg border p-2.5 text-left hover:border-brand ${complete ? 'border-line bg-white' : 'border-amber-300 bg-amber-50'} ${pc.isInstructor ? 'ring-1 ring-brand/30' : ''}`}>
              <div className="font-semibold">{pc.label}</div>
              <div className="mt-1.5 flex gap-1" aria-hidden>
                {pc.parts.map((p) => (
                  <span key={p.category_id} title={`${p.category}: ${p.item_id ? 'encoded' : 'not encoded'}`}
                    className={`h-1.5 flex-1 rounded-full ${p.item_id ? 'bg-brand' : 'bg-amber-300'}`} />
                ))}
              </div>
              <div className={`mt-1 text-xs ${complete ? 'text-muted' : 'text-amber-800'}`}>
                {complete ? 'Complete' : `${have}/${pc.parts.length} parts`}
              </div>
            </button>
          )
        })}
      </div>

      {openPc && (
        <PcDetail lab={lab} pc={openPc}
          onClose={() => setParams({})}
          onChanged={() => void load()} />
      )}
    </div>
  )
}

type Dialog =
  | { kind: 'encode'; categoryId: number; category: string }
  | { kind: 'edit'; item: ItemFull }
  | { kind: 'replace'; item: ItemFull }
  | { kind: 'history'; item: ItemFull }

function PcDetail({ lab, pc, onClose, onChanged }: { lab: string; pc: Pc; onClose: () => void; onChanged: () => void }) {
  const { locationByCode } = useRefData()
  const [items, setItems] = useState<ItemFull[] | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const locationId = locationByCode(lab)?.id ?? 0

  const load = useCallback(async () => {
    try {
      setItems(await api<ItemFull[]>('items.byWorkstation', { workstation_id: pc.id }))
    } catch {
      setItems([])
    }
  }, [pc.id])
  useEffect(() => { void load() }, [load])

  const changed = () => { setDialog(null); void load(); onChanged() }

  // setup parts first (from the view), then anything else installed on this PC
  const setupIds = new Set(pc.parts.map((p) => p.category_id))
  const extra = (items ?? []).filter((i) => !setupIds.has(i.category_id))
  const rows = [
    ...pc.parts.map((p) => ({ categoryId: p.category_id, category: p.category, item: items?.find((i) => i.category_id === p.category_id) })),
    ...extra.map((i) => ({ categoryId: i.category_id, category: i.category?.name ?? '', item: i })),
  ]

  return (
    <>
      <Modal title={`${lab} · ${pc.label}`} onClose={onClose} wide>
        {items === null ? <p className="text-muted">Loading…</p> : (
          <div className="-mx-5 -my-5 overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Part</th><th className="th">Brand / model</th>
                  <th className="th">Serial no.</th><th className="th">Property tag</th>
                  <th className="th">Remarks</th><th className="th" />
                </tr>
              </thead>
              <tbody>
                {rows.map(({ categoryId, category, item }) => (
                  <tr key={categoryId} className={item ? '' : 'bg-amber-50/60'}>
                    <td className="td font-medium">{category}</td>
                    {item ? (
                      <>
                        <td className="td">{[item.brand, item.model].filter(Boolean).join(' ') || '—'}</td>
                        <td className="td serial">{item.serial_no ?? '—'}</td>
                        <td className="td serial">{item.property_tag ?? '—'}</td>
                        <td className="td max-w-48 text-muted">{item.remarks}</td>
                        <td className="td whitespace-nowrap text-right">
                          <div className="flex justify-end gap-1">
                            <button className="btn btn-sm" onClick={() => setDialog({ kind: 'edit', item })}>Edit</button>
                            <button className="btn btn-sm" onClick={() => setDialog({ kind: 'replace', item })}>Replace</button>
                            <button className="btn btn-sm" onClick={() => setDialog({ kind: 'history', item })}>History</button>
                          </div>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="td text-amber-800" colSpan={4}>Not encoded yet</td>
                        <td className="td text-right">
                          <button className="btn btn-sm btn-primary"
                            onClick={() => setDialog({ kind: 'encode', categoryId, category })}>Encode</button>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {dialog?.kind === 'encode' && (
        <Modal title={`Encode ${dialog.category} · ${lab} ${pc.label}`} onClose={() => setDialog(null)}>
          <ItemForm mode="install" workstationId={pc.id} locationId={locationId}
            categoryId={dialog.categoryId} onSaved={changed} />
        </Modal>
      )}
      {dialog?.kind === 'edit' && (
        <Modal title={`Edit ${dialog.item.category?.name} · ${lab} ${pc.label}`} onClose={() => setDialog(null)}>
          <ItemForm mode="edit" item={dialog.item} onSaved={changed} />
        </Modal>
      )}
      {dialog?.kind === 'replace' && (
        <ReplaceDialog oldItem={dialog.item} pcLabel={`${lab} ${pc.label}`}
          onClose={() => setDialog(null)} onDone={changed} />
      )}
      {dialog?.kind === 'history' && (
        <Modal title={`History · ${dialog.item.category?.name} ${dialog.item.serial_no ?? dialog.item.property_tag ?? ''}`}
          onClose={() => setDialog(null)} wide>
          <HistoryList itemId={dialog.item.id} />
        </Modal>
      )}
    </>
  )
}
