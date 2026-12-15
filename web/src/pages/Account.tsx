import { useState, type FormEvent } from 'react'
import { PageHeader } from '../components/Layout'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { friendlyError } from '../lib/format'
import { arrivedToSetPassword, supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'

export function Account() {
  const { session, fullName, setFullName } = useAuth()
  const toast = useToast()
  const [name, setName] = useState(fullName)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')

  const saveName = async (e: FormEvent) => {
    e.preventDefault()
    try {
      await api('profile.update', { full_name: name.trim() })
      setFullName(name.trim())
      toast('success', 'Name saved. It appears on every change you make.')
    } catch (err) {
      toast('error', friendlyError(err))
    }
  }

  const savePassword = async (e: FormEvent) => {
    e.preventDefault()
    if (pw.length < 8) { toast('error', 'Use at least 8 characters.'); return }
    if (pw !== pw2) { toast('error', 'The two passwords do not match.'); return }
    const { error } = await supabase.auth.updateUser({ password: pw })
    if (error) toast('error', error.message)
    else { setPw(''); setPw2(''); toast('success', 'Password saved.') }
  }

  return (
    <div className="max-w-md">
      <PageHeader title="Account" />
      {arrivedToSetPassword && (
        <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          Welcome. Set your name and a password below so you can log in next time.
        </p>
      )}
      <form onSubmit={saveName} className="card mb-4 space-y-3 p-5">
        <p className="text-muted">{session?.user.email}</p>
        <div>
          <label className="label" htmlFor="full_name">Full name</label>
          <input id="full_name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn btn-primary">Save name</button>
      </form>
      <form onSubmit={savePassword} className="card space-y-3 p-5">
        <div>
          <label className="label" htmlFor="pw">New password</label>
          <input id="pw" type="password" className="input" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="pw2">Repeat it</label>
          <input id="pw2" type="password" className="input" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        </div>
        <button className="btn btn-primary">Set password</button>
      </form>
    </div>
  )
}
