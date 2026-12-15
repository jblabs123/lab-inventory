import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { blank, friendlyError, whereIs } from '../lib/format'
import { findExisting, missingNotice } from '../lib/queries'
import { useRefData } from '../lib/refdata'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import type { Item } from '../lib/types'

const schema = z.object({
  category_id: z.number({ error: 'Choose a category' }).int().positive('Choose a category'),
  brand: z.string(),
  model: z.string(),
  description: z.string(),
  serial_no: z.string(),
  property_tag: z.string(),
  remarks: z.string(),
  quantity: z.number({ error: 'Enter a number' }).int().min(0, 'Cannot be negative'),
  status: z.enum(['in_use', 'good', 'defective', 'returned']),
  location_id: z.number().int(),
}).refine((v) => !(v.serial_no.trim() || v.property_tag.trim()) || v.quantity === 1, {
  path: ['quantity'],
  message: 'Items with a serial number or property tag are counted one by one (quantity 1).',
})
type Values = z.infer<typeof schema>

type Props =
  /** Encode a part on an empty slot of a PC. */
  | { mode: 'install'; workstationId: string; locationId: number; categoryId: number; item?: undefined; onSaved: () => void }
  /** Add an item to office stock. */
  | { mode: 'stock'; item?: undefined; onSaved: () => void }
  /** Edit an existing item (installed or in stock). */
  | { mode: 'edit'; item: Item; onSaved: () => void }

export function ItemForm(props: Props) {
  const { categories, stockLocations } = useRefData()
  const toast = useToast()
  const [serverError, setServerError] = useState<string | null>(null)
  const item = props.item
  const installed = props.mode === 'install' || (props.mode === 'edit' && item?.workstation_id != null)

  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      category_id: item?.category_id ?? (props.mode === 'install' ? props.categoryId : 0),
      brand: item?.brand ?? '',
      model: item?.model ?? '',
      description: item?.description ?? '',
      serial_no: item?.serial_no ?? '',
      property_tag: item?.property_tag ?? '',
      remarks: item?.remarks ?? '',
      quantity: item?.quantity ?? 1,
      status: item?.status ?? (installed ? 'in_use' : 'good'),
      location_id: item?.location_id ?? (props.mode === 'install' ? props.locationId : stockLocations[0]?.id ?? 0),
    },
  })

  // A serial number or property tag means the item is tracked one by one.
  const serial = watch('serial_no')
  const tag = watch('property_tag')
  const tracked = Boolean(serial.trim() || tag.trim())
  useEffect(() => { if (tracked) setValue('quantity', 1) }, [tracked, setValue])

  const onSubmit = async (v: Values) => {
    setServerError(null)
    const fields = {
      brand: blank(v.brand), model: blank(v.model), description: blank(v.description),
      serial_no: blank(v.serial_no), property_tag: blank(v.property_tag), remarks: blank(v.remarks),
    }
    let res
    if (props.mode === 'install') {
      res = await supabase.from('items').insert({
        ...fields, category_id: props.categoryId, status: 'in_use', quantity: 1,
        workstation_id: props.workstationId, location_id: props.locationId,
      }).select('id').single()
    } else if (props.mode === 'stock') {
      res = await supabase.from('items').insert({
        ...fields, category_id: v.category_id, status: v.status, quantity: v.quantity,
        location_id: v.location_id, workstation_id: null,
      }).select('id').single()
    } else {
      const patch = installed
        ? fields
        : { ...fields, category_id: v.category_id, status: v.status, quantity: v.quantity, location_id: v.location_id }
      res = await supabase.from('items').update(patch).eq('id', props.item.id).select('id').single()
    }

    if (res.error) {
      let msg = friendlyError(res.error)
      if (res.error.code === '23505' && !msg.includes('PC already')) {
        const other = await findExisting(fields.serial_no, fields.property_tag, item?.id)
        if (other) msg += ` It is already in ${whereIs(other)}.`
      }
      setServerError(msg)
      return
    }
    toast('success', props.mode === 'edit' ? 'Changes saved.' : 'Item saved.')
    const notice = await missingNotice((res.data as { id: string }).id)
    if (notice) toast('notice', notice)
    props.onSaved()
  }

  const showStockFields = !installed
  const err = (k: keyof Values) => errors[k] && <p className="field-error">{errors[k]?.message}</p>

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-2 gap-x-4 gap-y-3">
      {showStockFields && (
        <div className="col-span-2">
          <label className="label" htmlFor="category_id">Category</label>
          <select id="category_id" className="input" {...register('category_id', { setValueAs: Number })}>
            <option value={0} disabled>Choose…</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {err('category_id')}
        </div>
      )}
      <div>
        <label className="label" htmlFor="brand">Brand</label>
        <input id="brand" className="input" autoFocus {...register('brand')} />
      </div>
      <div>
        <label className="label" htmlFor="model">Model</label>
        <input id="model" className="input" {...register('model')} />
      </div>
      <div>
        <label className="label" htmlFor="serial_no">Serial no.</label>
        <input id="serial_no" className="input serial" {...register('serial_no')} />
      </div>
      <div>
        <label className="label" htmlFor="property_tag">Property tag</label>
        <input id="property_tag" className="input serial" {...register('property_tag')} />
      </div>
      {showStockFields && (
        <>
          <div className="col-span-2">
            <label className="label" htmlFor="description">Description</label>
            <input id="description" className="input" placeholder="Optional, e.g. 24-port, 5 m Cat6" {...register('description')} />
          </div>
          <div>
            <label className="label" htmlFor="status">Status</label>
            <select id="status" className="input" {...register('status')}>
              <option value="good">Good</option>
              <option value="defective">Defective</option>
              <option value="returned">Returned</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="quantity">Quantity</label>
            <input id="quantity" type="number" min={0} className="input" readOnly={tracked}
              {...register('quantity', { valueAsNumber: true })} />
            {tracked
              ? <p className="mt-1 text-xs text-muted">Fixed at 1: it has a serial no. or tag.</p>
              : err('quantity')}
          </div>
          {stockLocations.length > 1 && (
            <div className="col-span-2">
              <label className="label" htmlFor="location_id">Stored at</label>
              <select id="location_id" className="input" {...register('location_id', { setValueAs: Number })}>
                {stockLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
          )}
        </>
      )}
      <div className="col-span-2">
        <label className="label" htmlFor="remarks">Remarks</label>
        <textarea id="remarks" rows={2} className="input" {...register('remarks')} />
      </div>
      {serverError && <p className="col-span-2 rounded-md bg-red-50 px-3 py-2 text-red-800">{serverError}</p>}
      <div className="col-span-2 flex justify-end gap-2 pt-1">
        <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
          {isSubmitting ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  )
}
