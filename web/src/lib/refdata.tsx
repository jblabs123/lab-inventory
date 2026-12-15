import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import type { Category, Location } from './types'

interface RefData {
  locations: Location[]
  categories: Category[]
  labs: Location[]
  stockLocations: Location[]
  loaded: boolean
  reload: () => Promise<void>
  locationByCode: (code: string) => Location | undefined
}

const RefContext = createContext<RefData | null>(null)

/** Locations and categories: small lists every page needs. */
export function RefDataProvider({ children }: { children: ReactNode }) {
  const [locations, setLocations] = useState<Location[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loaded, setLoaded] = useState(false)

  const reload = useCallback(async () => {
    const [l, c] = await Promise.all([
      supabase.from('locations').select('*').order('id'),
      supabase.from('categories').select('*').order('is_setup_part', { ascending: false }).order('id'),
    ])
    setLocations((l.data ?? []) as Location[])
    setCategories((c.data ?? []) as Category[])
    setLoaded(true)
  }, [])

  useEffect(() => { void reload() }, [reload])

  const value: RefData = {
    locations,
    categories,
    labs: locations.filter((l) => l.type === 'laboratory'),
    stockLocations: locations.filter((l) => l.type === 'office'),
    loaded,
    reload,
    locationByCode: (code) => locations.find((l) => l.code === code),
  }
  return <RefContext.Provider value={value}>{children}</RefContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useRefData(): RefData {
  const ctx = useContext(RefContext)
  if (!ctx) throw new Error('useRefData outside RefDataProvider')
  return ctx
}
