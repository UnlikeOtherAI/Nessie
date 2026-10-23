import { AuthSessionApiError, createApiClient as createPublicClient, type SessionPayload } from '@nessie/client-core'
import { createApiClient, getBaseUrl } from './api-client'
import { loadStoredAccountSlot } from './storage'
import { isNativeShell } from './tenant-navigation'
import { TENANT_RETURN_PARAM } from './tenant-return'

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
    const retryAfter = Number(response.headers.get('retry-after'))
    throw new AuthSessionApiError('The team address could not restore this sign-in.', 'HANDOFF_FAILED', response.status,
      response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined)
  }
  const payload = await response.json() as { data: SessionPayload }
  return payload.data
}

/** A throttled proof expires before the cooldown ends. Obtain a fresh one at its source. */
export const renewTenantHandoff = async (cleanPath: string): Promise<void> => {
  const { signInOrigin } = await createPublicClient({ baseUrl: getBaseUrl(), token: null })
    .get<{ signInOrigin: string | null }>(
      `/api/hosts/resolve?host=${encodeURIComponent(window.location.hostname)}`,
    )
  if (!signInOrigin || new URL(signInOrigin).origin === window.location.origin) {
    throw new Error('The sign-in origin could not be resolved.')
  }
  const target = new URL('/login', signInOrigin)
  target.searchParams.set(TENANT_RETURN_PARAM, new URL(cleanPath, window.location.origin).href)
  window.location.assign(target.href)
}
