import { AuthSessionApiError, type SessionPayload } from '@nessie/client-core'
import { createApiClient, getBaseUrl } from './api-client'
import { loadStoredAccountSlot } from './storage'
import { isNativeShell } from './tenant-navigation'

const FRAGMENT_KEY = 'nessie-handoff'

/** Fragments never reach the static server or a request's Referer. */
export const tenantHandoffUrl = (href: string, proof: string): string => {
  const target = new URL(href)
  const fragment = new URLSearchParams({ [FRAGMENT_KEY]: proof })
  if (target.hash) fragment.set('fragment', target.hash.slice(1))
  target.hash = fragment.toString()
  return target.href
}

export const readTenantHandoff = (href: string | undefined): { proof: string; cleanPath: string } | null => {
  if (!href) return null
  const url = new URL(href)
  const fragment = new URLSearchParams(url.hash.slice(1))
  const proof = fragment.get(FRAGMENT_KEY)
  if (proof === null) return null
  url.hash = fragment.get('fragment') ?? ''
  return { proof, cleanPath: `${url.pathname}${url.search}${url.hash}` }
}

/** Called after the session switch; no bearer or refresh token travels in the address. */
export const prepareTenantDocumentNavigation = async (href: string, token: string | null): Promise<string> => {
  const target = new URL(href)
  if (isNativeShell() || target.origin === window.location.origin) return href
  const slot = loadStoredAccountSlot()
  const result = await createApiClient(token).post<{ proof: string }>('/api/auth/tenant-handoff', {
    targetOrigin: target.origin,
  }, slot ? { 'x-nessie-account-slot': slot } : {})
  return tenantHandoffUrl(href, result.proof)
}

export const redeemTenantHandoff = async (proof: string): Promise<SessionPayload> => {
  const response = await fetch(`${getBaseUrl()}/api/auth/refresh`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ handoff: proof }), credentials: 'include',
  })
  if (!response.ok) {
    throw new AuthSessionApiError('The team address could not restore this sign-in.', 'HANDOFF_FAILED', response.status)
  }
  const payload = await response.json() as { data: SessionPayload }
  return payload.data
}
