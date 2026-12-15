export type ItemStatus = 'in_use' | 'good' | 'defective' | 'returned'
export type StockStatus = Exclude<ItemStatus, 'in_use'>
export type MissingStatus = 'missing' | 'found'

export interface Location {
  id: number
  code: string
  name: string
  type: 'laboratory' | 'office'
}

export interface Category {
  id: number
  name: string
  is_setup_part: boolean
}

export interface Item {
  id: string
  category_id: number
  brand: string | null
  model: string | null
  description: string | null
  serial_no: string | null
  property_tag: string | null
  serial_key: string | null
  tag_key: string | null
  quantity: number
  status: ItemStatus
  location_id: number
  workstation_id: string | null
  remarks: string | null
  created_at: string
  updated_at: string
}

/** Item with the joins from ITEM_SELECT. */
export interface ItemFull extends Item {
  category: { name: string } | null
  location: { code: string } | null
  workstation: { label: string } | null
}

export const ITEM_SELECT =
  '*, category:categories(name), location:locations(code), workstation:workstations(label)'

export interface WorkstationPart {
  workstation_id: string
  lab: string
  label: string
  pc_number: number | null
  is_instructor: boolean
  category_id: number
  category: string
  item_id: string | null
  brand: string | null
  model: string | null
  serial_no: string | null
  property_tag: string | null
  remarks: string | null
}

export interface MissingRow {
  id: string
  category_id: number | null
  category_name: string | null
  brand: string | null
  model: string | null
  description: string | null
  serial_no: string | null
  property_tag: string | null
  last_known_location: string | null
  last_known_pc: string | null
  inventory_year: number | null
  status: MissingStatus
  remarks: string | null
  created_at: string
  resolved_at: string | null
  match_item_id: string | null
  matched_by: 'serial number' | 'property tag' | null
  match_location: string | null
  match_pc: string | null
  match_status: ItemStatus | null
  suggested_remark: string | null
}

export interface HistoryRow {
  id: number
  item_id: string
  action: string
  old_status: ItemStatus | null
  new_status: ItemStatus | null
  old_quantity: number | null
  new_quantity: number | null
  remarks: string | null
  performed_at: string
  item: {
    brand: string | null
    model: string | null
    serial_no: string | null
    property_tag: string | null
    category: { name: string } | null
  } | null
  from_loc: { code: string } | null
  to_loc: { code: string } | null
  from_ws: { label: string } | null
  to_ws: { label: string } | null
  by: { full_name: string } | null
}

export const HISTORY_SELECT = `
  id, item_id, action, old_status, new_status, old_quantity, new_quantity, remarks, performed_at,
  item:items!item_history_item_id_fkey(brand, model, serial_no, property_tag, category:categories(name)),
  from_loc:locations!item_history_from_location_id_fkey(code),
  to_loc:locations!item_history_to_location_id_fkey(code),
  from_ws:workstations!item_history_from_workstation_id_fkey(label),
  to_ws:workstations!item_history_to_workstation_id_fkey(label),
  by:profiles!item_history_performed_by_fkey(full_name)`
