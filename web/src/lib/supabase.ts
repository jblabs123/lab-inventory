import { createClient } from '@supabase/supabase-js'

// Supabase is used for login only (accounts, invites, password reset).
// All inventory data lives in Google Sheets behind the Apps Script API (./api.ts).

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const isConfigured = Boolean(url && key)

// Captured before supabase-js reads and clears the URL hash, so an invite or
// password-reset link can send the user to the "set your password" form.
export const arrivedToSetPassword = /type=(invite|recovery)/.test(window.location.hash)

export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing-key')
