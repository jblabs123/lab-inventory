import { toKey } from './format'
import { supabase } from './supabase'
import { ITEM_SELECT, type ItemFull, type MissingRow } from './types'

const PAGE = 1000

/** PostgREST returns at most 1000 rows per request; this keeps asking until done. */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw error
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** Notice text if this item matches an open record on the missing list. */
export async function missingNotice(itemId: string): Promise<string | null> {
  const { data } = await supabase
    .from('missing_items_view')
    .select('last_known_location, last_known_pc')
    .eq('match_item_id', itemId)
    .eq('status', 'missing')
    .limit(1)
  const row = (data as Pick<MissingRow, 'last_known_location' | 'last_known_pc'>[] | null)?.[0]
  if (!row) return null
  const seen = [row.last_known_location, row.last_known_pc].filter(Boolean).join(' ')
  return `This item is listed as missing${seen ? ` (last seen ${seen})` : ''}.`
}

/** The item that already uses this serial number or property tag, if any. */
export async function findExisting(serial: string | null, tag: string | null, exceptId?: string) {
  const filters: string[] = []
  if (serial && toKey(serial)) filters.push(`serial_key.eq.${toKey(serial)}`)
  if (tag && toKey(tag)) filters.push(`tag_key.eq.${toKey(tag)}`)
  if (filters.length === 0) return null
  let q = supabase.from('items').select(ITEM_SELECT).or(filters.join(',')).limit(1)
  if (exceptId) q = q.neq('id', exceptId)
  const { data } = await q
  return ((data ?? []) as ItemFull[])[0] ?? null
}
