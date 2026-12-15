import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Layout } from './components/Layout'
import { apiConfigured } from './lib/api'
import { useAuth } from './lib/auth'
import { RefDataProvider } from './lib/refdata'
import { arrivedToSetPassword, isConfigured } from './lib/supabase'
import { Account } from './pages/Account'
import { Dashboard } from './pages/Dashboard'
import { History } from './pages/History'
import { Laboratories } from './pages/Laboratories'
import { Login } from './pages/Login'
import { MissingItems } from './pages/MissingItems'
import { OfficeStock } from './pages/OfficeStock'
import { Search } from './pages/Search'

function Protected() {
  const { session, loading } = useAuth()
  const location = useLocation()
  if (loading) return <p className="p-8 text-muted">Loading…</p>
  if (!session) return <Navigate to="/login" replace />
  if (arrivedToSetPassword && location.pathname !== '/account' && !sessionStorage.getItem('pw-prompted')) {
    sessionStorage.setItem('pw-prompted', '1')
    return <Navigate to="/account" replace />
  }
  return (
    <RefDataProvider>
      <Layout />
    </RefDataProvider>
  )
}

export default function App() {
  if (!isConfigured || !apiConfigured) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <h1 className="text-lg font-semibold">The app is not configured</h1>
        <p className="mt-2 text-muted">
          Copy <code>.env.example</code> to <code>.env</code> and fill in <code>VITE_SUPABASE_URL</code>,{' '}
          <code>VITE_SUPABASE_ANON_KEY</code> (login) and <code>VITE_GOOGLE_APPS_SCRIPT_URL</code> (the data API),
          then restart the dev server. On Vercel, add them as environment variables.
        </p>
      </div>
    )
  }
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Protected />}>
        <Route index element={<Dashboard />} />
        <Route path="labs" element={<Laboratories />} />
        <Route path="labs/:lab" element={<Laboratories />} />
        <Route path="stock" element={<OfficeStock />} />
        <Route path="missing" element={<MissingItems />} />
        <Route path="history" element={<History />} />
        <Route path="search" element={<Search />} />
        <Route path="account" element={<Account />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
