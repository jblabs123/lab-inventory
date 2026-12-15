import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '../components/Layout'
import { useRefData } from '../lib/refdata'
import { supabase } from '../lib/supabase'

interface Counts {
  inUse: number; good: number; defective: number; returned: number
  missingOpen: number; missingSuggested: number
  perLab: Record<string, number>
}

async function count(q: PromiseLike<{ count: number | null }>): Promise<number> {
  return (await q).count ?? 0
}

export function Dashboard() {
  const { labs, categories } = useRefData()
  const [c, setC] = useState<Counts | null>(null)
  const partsPerPc = categories.filter((x) => x.is_setup_part).length

  useEffect(() => {
    if (labs.length === 0) return
    const items = () => supabase.from('items').select('id', { count: 'exact', head: true })
    const missing = () => supabase.from('missing_items_view').select('id', { count: 'exact', head: true }).eq('status', 'missing')
    void Promise.all([
      count(items().eq('status', 'in_use')),
      count(items().eq('status', 'good')),
      count(items().eq('status', 'defective')),
      count(items().eq('status', 'returned')),
      count(missing()),
      count(missing().not('match_item_id', 'is', null)),
      ...labs.map((l) => count(items().not('workstation_id', 'is', null).eq('location_id', l.id))),
    ]).then(([inUse, good, defective, returned, missingOpen, missingSuggested, ...lab]) => {
      setC({
        inUse, good, defective, returned, missingOpen, missingSuggested,
        perLab: Object.fromEntries(labs.map((l, i) => [l.code, lab[i]])),
      })
    })
  }, [labs])

  const tiles = [
    { label: 'In use', value: c?.inUse, to: '/labs', tone: 'text-sky-800' },
    { label: 'Good spares', value: c?.good, to: '/stock?status=good', tone: 'text-emerald-800' },
    { label: 'Defective', value: c?.defective, to: '/stock?status=defective', tone: 'text-red-800' },
    { label: 'Returned', value: c?.returned, to: '/stock?status=returned', tone: 'text-stone-700' },
    { label: 'Missing, still open', value: c?.missingOpen, to: '/missing?filter=open', tone: 'text-ink' },
    { label: 'Missing with a suggested match', value: c?.missingSuggested, to: '/missing?filter=suggested', tone: 'text-amber-800' },
  ]

  return (
    <div>
      <PageHeader title="Dashboard" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.label} to={t.to} className="card block p-4 hover:border-brand">
            <div className="text-muted">{t.label}</div>
            <div className={`mt-1 text-3xl font-semibold tabular-nums ${t.tone}`}>{t.value ?? '…'}</div>
          </Link>
        ))}
      </div>

      <h2 className="mt-8 mb-3 font-semibold">Encoding progress</h2>
      <div className="card divide-y divide-line">
        {labs.map((l) => {
          const total = 52 * partsPerPc
          const done = c?.perLab[l.code] ?? 0
          const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0
          return (
            <Link key={l.id} to={`/labs/${l.code}`} className="flex items-center gap-4 px-4 py-3 hover:bg-paper">
              <span className="w-14 font-medium">{l.code}</span>
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-paper ring-1 ring-line">
                <span className="block h-full bg-brand" style={{ width: `${pct}%` }} />
              </span>
              <span className="w-40 text-right text-muted tabular-nums">
                {c ? `${done} of ${total} parts · ${pct}%` : '…'}
              </span>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
