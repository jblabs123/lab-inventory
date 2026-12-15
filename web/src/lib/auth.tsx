import type { Session } from '@supabase/supabase-js'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import { supabase } from './supabase'

interface AuthState {
  session: Session | null
  loading: boolean
  fullName: string
  setFullName: (name: string) => void
}

const AuthContext = createContext<AuthState>({
  session: null, loading: true, fullName: '', setFullName: () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [fullName, setFullName] = useState('')

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  const userId = session?.user.id
  useEffect(() => {
    if (!userId) { setFullName(''); return }
    api<{ full_name: string }>('me')
      .then((me) => setFullName(me.full_name))
      .catch(() => setFullName(''))
  }, [userId])

  return (
    <AuthContext.Provider value={{ session, loading, fullName, setFullName }}>
      {children}
    </AuthContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext)
