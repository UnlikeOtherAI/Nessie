import { AuthSessionApiError, type SessionPayload } from '@nessie/client-core'
import { createApiClient, getBaseUrl } from './api-client'
import { parseTeamArrivalCallbackUrl } from './external-auth-callback'
import { readPortableSignIn, type PortableSignIn } from './portable-sign-in'
import { readPendingExternalAuth } from './pkce'
import { loadStoredAccountSlot } from './storage'
import { isNativeShell, parseAbsoluteUrl } from './tenant-navigation'
import { TENANT_RETURN_PARAM } from './tenant-return'

const FRAGMENT_KEY = 'nessie-handoff'
const ENTRY_FRAGMENT_KEY = 'nessie-entry'
const BROWSER_ENTRY_SEGMENT = 'open-in-browser'
// Sections matched by Apple Universal Links and Android App Links
// (mobile/variants/hosted-links.js, infrastructure/docker/native-links/).
const NATIVE_LINK_SECTIONS = new Set([
  'admin', 'alerts', 'channels', 'comms', 'dev', 'documents', 'finance',
  'knowledge-base', 'mail', 'news', 'projects', 'search', 'settings',
  'threads', 'unread-messages',
])

const browserEntryPathname = (pathname: string): string => {
  if (pathname === '/app' || pathname.startsWith('/app/')) return `/app/${BROWSER_ENTRY_SEGMENT}`
  const segments = pathname.split('/').filter(Boolean)
  if (segments.length >= 2 && NATIVE_LINK_SECTIONS.has(segments[1]!)) {
    return `/${segments[0]}/${BROWSER_ENTRY_SEGMENT}`
  }
  return `/${BROWSER_ENTRY_SEGMENT}`
}

const safeSameOriginPath = (raw: string | null, origin: string): URL | null => {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || /[\u0000-\u001f\u007f]/.test(raw)) return null
  try {
    const resolved = new URL(raw, origin)
    return resolved.origin === origin ? resolved : null
  } catch { return null }
}

export type IncomingTenantSession =
  | { kind: 'handoff'; proof: string; cleanPath: string }
  | { kind: 'landing-entry'; selector: string; target: string | null; cleanPath: string }
  /** A sign-in whose code the provider delivered to this team's own address. */
  | { kind: 'sign-in'; code: string; redirectUri: string; signIn: PortableSignIn; cleanPath: string }

const TEAM_LANDING_ROUTE = '/channels'

/**
 * Where a sign-in that finished on a team's address opens: the screen the
 * person asked for before signing in, when it is on this team's address, and
 * the team's landing otherwise. The team they chose at the provider is the one
 * they enter; an address of another team is not followed.
 */
const signInArrivalPath = (teamPath: string, returnUrl: string | undefined, origin: string): string => {
  const landing = `${teamPath}${TEAM_LANDING_ROUTE}`
  const target = parseAbsoluteUrl(returnUrl)
  if (!target) return landing
  const asked = `${target.pathname}${target.search}${target.hash}`
  return target.origin === origin && target.pathname.startsWith(`${teamPath}/`)
    && !target.pathname.startsWith(`${teamPath}/login`) ? asked : landing
}

/**
 * The code is spent by the exchange and never survives a reload, so the
 * address is cleaned before the exchange is sent, as a handoff's fragment is.
 * The pending record holds the verifier the exchange needs; a code without
 * one is not an entry (`discardOrphanTeamArrival`).
 */
const readTeamSignIn = (href: string): IncomingTenantSession | null => {
  const arrival = parseTeamArrivalCallbackUrl(href)
  if (!arrival) return null
  const signIn = readPortableSignIn(arrival.state)
  if (!signIn) return null
  return { kind: 'sign-in', code: arrival.code, redirectUri: arrival.redirectUri, signIn,
    cleanPath: signInArrivalPath(arrival.teamPath, signIn.returnUrl, new URL(href).origin) }
}

/**
 * A code on a team's address that nothing here can exchange (its pending
 * record is gone: an old link, another browser) is dropped from the address,
 * so it is neither carried into a later sign-in's return nor taken for a
 * callback this page is completing. The visit then proceeds as any other.
 */
export const discardOrphanTeamArrival = (): void => {
  if (typeof window === 'undefined') return
  if (isNativeShell()) {
    const href = window.location?.href
    if (!href) return
    const entry = readBrowserEntryFragment(href)
    if (entry) window.history.replaceState(window.history.state, '', window.location.origin + entry.cleanPath)
    return
  }
  const arrival = parseTeamArrivalCallbackUrl(window.location.href)
  if (!arrival || readPortableSignIn(arrival.state)) return
  // A code this origin's own pending sign-in launched is an ordinary callback
  // under the app's folder (the family address's `/app/login`), not an orphan.
  if (readPendingExternalAuth()?.state === arrival.state) return
  window.history.replaceState(window.history.state, '', `${arrival.teamPath}${TEAM_LANDING_ROUTE}`)
}

/** The server verifies the signed target; local entry may stay on its origin. */
const landingTarget = (raw: string | undefined, currentOrigin: string): string | null => {
  if (!raw) return null
  try {
    const target = new URL(raw)
    if (target.username || target.password || (target.protocol !== 'https:' && target.protocol !== 'http:')) return null
    if (target.protocol === 'http:' && target.origin !== currentOrigin) return null
    // The signature binds the exact published value, not a normalized URL.
    return raw
  } catch { return null }
}

/** Fragments never reach the static server or a request's Referer. */
export const tenantHandoffUrl = (href: string, proof: string): string => {
  const target = new URL(href)
  const fragment = new URLSearchParams({ [FRAGMENT_KEY]: proof })
  if (target.hash) fragment.set('fragment', target.hash.slice(1))
  target.hash = fragment.toString()
  return target.href
}

/**
 * Rewrite a tenant handoff URL onto a path outside Universal Links / App Links
 * while carrying the intended destination in the fragment. Opening it stays in
 * the browser and `readTenantHandoff` restores the original route on arrival.
 */
export const toBrowserEntryHandoffUrl = (href: string): string => {
  const handoff = readTenantHandoff(href)
  if (!handoff) return href
  const target = new URL(href)
  const clean = new URL(handoff.cleanPath, target.origin)
  const fragment = new URLSearchParams({
    [FRAGMENT_KEY]: handoff.proof,
    path: `${clean.pathname}${clean.search}`,
  })
  if (clean.hash) fragment.set('fragment', clean.hash.slice(1))
  target.pathname = browserEntryPathname(clean.pathname)
  target.search = ''
  target.hash = fragment.toString()
  return target.href
}

export const readTenantHandoff = (href: string | undefined): { proof: string; cleanPath: string } | null => {
  if (!href) return null
  const url = new URL(href)
  const fragment = new URLSearchParams(url.hash.slice(1))
  const proof = fragment.get(FRAGMENT_KEY)
  if (proof === null) return null
  const destination = safeSameOriginPath(fragment.get('path'), url.origin) ?? url
  destination.hash = fragment.get('fragment') ?? ''
  return { proof, cleanPath: `${destination.pathname}${destination.search}${destination.hash}` }
}

const readBrowserEntryFragment = (href: string): IncomingTenantSession | null => {
  const url = new URL(href)
  const fragment = new URLSearchParams(url.hash.slice(1))
  const entries = fragment.getAll(ENTRY_FRAGMENT_KEY)
  if (entries.length) {
    url.hash = ''
    const returns = url.searchParams.getAll(TENANT_RETURN_PARAM)
    return { kind: 'landing-entry',
      selector: entries.length === 1 && !fragment.has(FRAGMENT_KEY) ? entries[0] ?? '' : '',
      target: returns.length === 1 ? landingTarget(returns[0], url.origin) : null,
      cleanPath: `${url.pathname}${url.search}${url.hash}` }
  }
  const handoff = readTenantHandoff(href)
  return handoff ? { kind: 'handoff', ...handoff } : null
}

/** Native windows restore their own session even if a reload carries an old browser handoff. */
export const readIncomingTenantSession = (href: string | undefined): IncomingTenantSession | null =>
  href && !isNativeShell() ? readBrowserEntryFragment(href) ?? readTeamSignIn(href) : null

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

const redeemIncomingSession = async (
  body: Record<string, string>, signal?: AbortSignal,
): Promise<SessionPayload> => {
  const response = await fetch(`${getBaseUrl()}/api/auth/refresh`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), credentials: 'include', signal,
  })
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('retry-after'))
    throw new AuthSessionApiError('The team address could not restore this sign-in.', 'HANDOFF_FAILED', response.status,
      response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined)
  }
  const payload = await response.json() as { data: SessionPayload }
  signal?.throwIfAborted()
  return payload.data
}

export const redeemTenantHandoff = (proof: string, signal?: AbortSignal): Promise<SessionPayload> =>
  redeemIncomingSession({ handoff: proof }, signal)

export const redeemLandingEntry = (
  selector: string, target: string | null, signal?: AbortSignal,
): Promise<SessionPayload> => {
  if (!selector || !target) {
    return Promise.reject(new AuthSessionApiError('The team entry is invalid.', 'HANDOFF_FAILED', 400))
  }
  return redeemIncomingSession({ landingEntry: selector, landingTarget: target }, signal)
}

/** A throttled proof expires before the cooldown ends. Obtain a fresh one at its source. */
export const renewTenantHandoff = async (cleanPath: string, signal?: AbortSignal): Promise<void> => {
  signal?.throwIfAborted()
  const response = await fetch(
    `${getBaseUrl()}/api/hosts/resolve?host=${encodeURIComponent(window.location.hostname)}`,
    { method: 'GET', credentials: 'include', signal },
  )
  if (!response.ok) throw new Error('The sign-in origin could not be resolved.')
  const { data } = await response.json() as { data: { signInOrigin: string | null } }
  // Fetch also cancels a pending body read. Check again before a late result can navigate.
  signal?.throwIfAborted()
  const signInOrigin = data?.signInOrigin
  if (!signInOrigin || new URL(signInOrigin).origin === window.location.origin) {
    throw new Error('The sign-in origin could not be resolved.')
  }
  const target = new URL('/login', signInOrigin)
  target.searchParams.set(TENANT_RETURN_PARAM, new URL(cleanPath, window.location.origin).href)
  window.location.assign(target.href)
}
