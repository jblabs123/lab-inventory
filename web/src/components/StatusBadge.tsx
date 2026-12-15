import { STATUS_LABEL } from '../lib/format'
import type { ItemStatus } from '../lib/types'

const STYLE: Record<ItemStatus, string> = {
  in_use: 'bg-sky-50 text-sky-800 ring-sky-200',
  good: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  defective: 'bg-red-50 text-red-800 ring-red-200',
  returned: 'bg-stone-100 text-stone-700 ring-stone-300',
}

export function StatusBadge({ status }: { status: ItemStatus }) {
  return (
    <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset ${STYLE[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  )
}
