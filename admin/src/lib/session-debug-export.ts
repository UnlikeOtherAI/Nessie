import { getBaseUrl } from './api-client'
import { loadStoredAccountSlot, loadStoredToken } from './storage'

export const issueSessionDebugCode = async (previousToken?: string): Promise<string> => {
  const response = await fetch(`${getBaseUrl()}/api/auth/debug-login/issue`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loadStoredToken() ?? ''}`,
      ...(loadStoredAccountSlot() ? { 'x-nessie-account-slot': loadStoredAccountSlot()! } : {}) },
    body: JSON.stringify({ previousToken }),
  })
  if (!response.ok) throw new Error('A login code could not be created.')
  const payload = await response.json() as { data: { token: string; url: string } }
  return JSON.stringify({ url: payload.data.url, token: payload.data.token }, null, 2)
}

export const previousUnexpiredDebugToken = (value: string, issuedAt: number, now = Date.now()): string | undefined =>
  value && now - issuedAt < 30 * 60 * 1000 ? (JSON.parse(value) as { token: string }).token : undefined
