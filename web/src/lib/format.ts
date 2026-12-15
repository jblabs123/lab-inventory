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

interface PgError { code?: string; message?: string; details?: string }

/** Turns Postgres / PostgREST errors into a sentence a user can act on. */
export function friendlyError(err: unknown): string {
  const e = (err ?? {}) as PgError
  const msg = `${e.message ?? ''} ${e.details ?? ''}`
  if (e.code === '23505') {
    if (msg.includes('items_serial_key_uq')) return 'This serial number is already encoded.'
    if (msg.includes('items_tag_key_uq')) return 'This property tag is already encoded.'
    if (msg.includes('items_one_part_per_category')) return 'This PC already has a part in that category.'
    return 'That value is already used.'
  }
  if (e.code === '23514') {
    if (msg.includes('serialized_means_single'))
      return 'An item with a serial number or property tag is counted one by one (quantity 1).'
    if (msg.includes('missing_has_id')) return 'Enter a serial number or a property tag.'
    if (msg.includes('installed_means_in_use')) return 'An installed part must be In use, and a stock item cannot be.'
  }
  if (e.code === '42501' || msg.includes('JWT')) return 'Your session has ended. Please log in again.'
  return e.message || 'Something went wrong.'
}
