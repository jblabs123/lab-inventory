import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import { friendlyError } from './format'
import type { Category, Location } from './types'

interface RefData {
  locations: Location[]
  categories: Category[]
  labs: Location[]
  stockLocations: Location[]
  loaded: boolean
  /** Why the lists could not be loaded, if they could not. */
  error: string | null
  reload: () => Promise<void>
  locationByCode: (code: string) => Location | undefined
}

const RefContext = createContext<RefData | null>(null)

/** Locations and categories: small lists every page needs. */
export function RefDataProvider({ children }: { children: ReactNode }) {
  const [locations, setLocations] = useState<Location[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const ref = await api<{ locations: Location[]; categories: Category[] }>('ref')
      setLocations(ref.locations)
      setCategories(ref.categories)
      setError(null)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setLoaded(true)
    }
  }, [])

  useEffect(() => { void reload() }, [reload])

  const value: RefData = {
    locations,
    categories,
    labs: locations.filter((l) => l.type === 'laboratory'),
    stockLocations: locations.filter((l) => l.type === 'office'),
    loaded,
    error,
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
