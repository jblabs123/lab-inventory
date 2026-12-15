import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'

const NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/labs', label: 'Laboratories' },
  { to: '/stock', label: 'Office Stock' },
  { to: '/missing', label: 'Missing Items' },
  { to: '/history', label: 'Item History' },
  { to: '/search', label: 'Search' },
]

const link = ({ isActive }: { isActive: boolean }) =>
  `block shrink-0 rounded-md px-3 py-1.5 ${isActive ? 'bg-brand-soft font-medium text-brand' : 'text-muted hover:bg-paper hover:text-ink'}`

export function Layout() {
  const { session, fullName } = useAuth()
  return (
    <div className="min-h-screen md:grid md:grid-cols-[13rem_1fr]">
      <aside className="flex flex-col border-b border-line bg-white md:sticky md:top-0 md:h-screen md:border-r md:border-b-0">
        <div className="px-4 pt-4 pb-3">
          <div className="font-semibold text-brand">Lab Inventory</div>
          <div className="text-xs text-muted">C5 · C6 · C7 · N301 · Office</div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible">
          {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={link}>{n.label}</NavLink>)}
        </nav>
        <div className="mt-auto hidden border-t border-line px-4 py-3 md:block">
          <div className="truncate font-medium">{fullName || session?.user.email}</div>
          <div className="mt-1 flex gap-3 text-xs">
            <NavLink to="/account" className="text-muted hover:text-ink">Account</NavLink>
            <button className="text-muted hover:text-ink" onClick={() => void supabase.auth.signOut()}>Sign out</button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-6 md:px-8">
        <Outlet />
      </main>
    </div>
  )
}

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-semibold">{title}</h1>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}
