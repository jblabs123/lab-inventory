import type { ItemFull, ItemStatus } from './types'

export const STATUS_LABEL: Record<ItemStatus, string> = {
  in_use: 'In use',
  good: 'Good',
  defective: 'Defective',
  returned: 'Returned',
}

export const ACTION_LABEL: Record<string, string> = {
  added: 'Added',
  installed: 'Installed',
  removed: 'Removed',
  moved: 'Moved',
  status_changed: 'Status changed',
  quantity_changed: 'Quantity changed',
  edited: 'Edited',
  replaced_out: 'Replaced (taken out)',
  replaced_in: 'Replaced (put in)',
  taken_from_stock: 'Taken from stock',
}

/** Same cleaning the database uses for serial_key / tag_key. */
export function toKey(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
}

/** '' → null, trims everything else. */
export function blank(value: string | null | undefined): string | null {
  const v = (value ?? '').trim()
  return v === '' ? null : v
}

export function whereIs(item: ItemFull): string {
  const loc = item.location?.code ?? '?'
  if (item.workstation) return `${loc} – ${item.workstation.label}`
  return `${loc} stock (${STATUS_LABEL[item.status].toLowerCase()})`
}

export function brandModel(x: { brand: string | null; model: string | null }): string {
  return [x.brand, x.model].filter(Boolean).join(' ') || '—'
}

const dateFmt = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})
export function formatDate(iso: string): string {
  return dateFmt.format(new Date(iso))
}

/** The message to show for a failed request (the backend already words its errors for users). */
export function friendlyError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  return 'Something went wrong.'
}
