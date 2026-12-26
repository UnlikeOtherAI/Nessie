import { getBaseUrl } from './api-client'
import { loadStoredAccountSlot, loadStoredToken } from './storage'

export const issueSessionDebugCode = async (previousToken?: string, purpose: 'admin' = 'admin'): Promise<string> => {
  void purpose
  const response = await fetch(`${getBaseUrl()}/api/auth/debug-login/admin-issue`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loadStoredToken() ?? ''}`,
      ...(loadStoredAccountSlot() ? { 'x-nessie-account-slot': loadStoredAccountSlot()! } : {}) },
    body: JSON.stringify({ previousToken }),
  })
  if (!response.ok) throw new Error('A login code could not be created.')
  const payload = await response.json() as { data: { token: string; url: string } }
  return JSON.stringify({ url: payload.data.url, token: payload.data.token }, null, 2)
}
