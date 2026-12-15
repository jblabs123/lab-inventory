import { supabase } from './supabase'

/** Google Apps Script Web App that stores the data in Google Sheets. */
const API_URL = import.meta.env.VITE_GOOGLE_APPS_SCRIPT_URL as string | undefined

export const apiConfigured = Boolean(API_URL)

export class ApiError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

interface Envelope<T> {
  ok: boolean
  data?: T
  error?: { code: string; message: string }
}

/**
 * Calls one backend action. The user's Supabase login token goes with every request;
 * the Apps Script checks it before reading or writing anything.
 *
 * Sent as text/plain so the browser does not send a CORS preflight, which Apps Script
 * Web Apps cannot answer.
 */
export async function api<T>(action: string, params: object = {}): Promise<T> {
  if (!API_URL) throw new ApiError('setup', 'VITE_GOOGLE_APPS_SCRIPT_URL is not set.')
  const { data } = await supabase.auth.getSession()
  let res: Response
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: data.session?.access_token ?? null, params }),
    })
  } catch {
    throw new ApiError('network', 'Cannot reach the inventory server. Check your internet connection.')
  }
  let body: Envelope<T>
  try {
    body = (await res.json()) as Envelope<T>
  } catch {
    throw new ApiError('server', `The inventory server answered with HTTP ${res.status}.`)
  }
  if (!body.ok) throw new ApiError(body.error?.code ?? 'server', body.error?.message ?? 'Something went wrong.')
  return body.data as T
}
