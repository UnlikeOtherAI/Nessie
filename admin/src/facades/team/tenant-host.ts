import { useEffect } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { INTERFACE_APP_BASE_PATH } from '@nessie/schemas'

import { tenantHostKeys } from './keys'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useSessionQueryClient } from '../../providers/session-query-client'
import { createSessionReadClient, renewExpiredBearer } from '../../lib/api-client'
import { resolveTenantHost, type TenantHost, type TenantTeam } from '../../lib/tenant-host'
import {
  shouldForgetTenantTeamAnswer, shouldRetryTenantHostError, tenantHostRetryDelay,
} from '../../lib/tenant-host-retry'
import {
  forgetTenantTeamAnswer, readTenantTeamAnswer, rememberTenantTeamAnswer,
} from '../../lib/tenant-team-storage'
import { currentTeamPath, tenantTeamQuery } from '../../lib/team-path'
import { isNativeShell } from '../../lib/tenant-navigation'
import { nativeInterfaceApp } from '../../lib/native-shell'
export type { TenantHost, TenantOrganisation, TenantTeam } from '../../lib/tenant-host'

/**
 * Public organisation resolution and authenticated team-path admission are
 * separate. The first supplies branding before sign-in; the second names only
 * a team the caller currently holds. Shared browser entry and local installs
 * have no tenant. Legacy two-label hosts remain readable during migration.
 */

/**
 * A hostname that could not possibly be a tenant host.
 *
 * A tenant host is at least `<something>.<base domain>`, and a base domain is
 * itself at least two labels — so anything with fewer than two labels, a bare
 * IP, or `localhost` is out. This is a cheap negative filter that keeps local
 * development and the end-to-end suites from making a request that can only
 * ever answer "no"; the server still decides, against its configured base
 * domain, for everything that gets past it.
 */
const couldBeTenantHost = (hostname: string): boolean => {
  if (!hostname || hostname === 'localhost') return false
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.startsWith('[')) return false
  return hostname.split('.').filter(Boolean).length >= 2
}

const canonicalNativeHost = (): TenantHost => {
  const interfaceApp = nativeInterfaceApp()
  return interfaceApp ? { kind: null, interfaceApp } : { kind: null }
}

export const useTenantHost = () => {
  const hostname = typeof window === 'undefined' ? '' : window.location.hostname
  const canonicalNative = typeof window !== 'undefined' && isNativeShell()
    && (window as Window & { __nessieNativeAdminOrigin?: string }).__nessieNativeAdminOrigin === window.location.origin
  // Older shells publish only their origin. When launched under the interface
  // folder, ask the host resolver which app lives there before creating the router.
  const pathname = typeof window === 'undefined' ? '' : window.location.pathname
  const inAppFolder = pathname === INTERFACE_APP_BASE_PATH || pathname.startsWith(`${INTERFACE_APP_BASE_PATH}/`)
  // A shell that names its app (Nessie Family), or one at its origin's root,
  // needs no lookup: the answer is known before the router exists.
  const knownNative = canonicalNative && (nativeInterfaceApp() !== null || !inAppFolder)
  const enabled = couldBeTenantHost(hostname) && !knownNative
  // One answer per document, read by the bootstrap, the gate and screens
  // inside a team's own client alike (session-query-client.ts).
  const queryClient = useSessionQueryClient()

  return useQuery({
    queryKey: tenantHostKeys.resolve(hostname),
    enabled,
    // The installed wrapper owns its canonical origin. This is routing only:
    // selected-team access is still admitted by the API, never by this hint.
    // Nessie Family's origin is the family address, whose app lives in a
    // folder; the app says which it is, so it routes as a browser there does.
    initialData: knownNative ? canonicalNativeHost() : undefined,
    // The answer cannot change while the page is open — the hostname is fixed
    // for the document — so never refetch it.
    staleTime: Infinity,
    gcTime: Infinity,
    // Retry transient gateway/transport drops with bounded jittered backoff
    // before the gate offers recovery. A failed public lookup never
    // establishes that the browser is on the ordinary host.
    retry: shouldRetryTenantHostError,
    retryDelay: tenantHostRetryDelay,
    placeholderData: keepPreviousData,
    queryFn: () =>
      // This is a public hostname lookup. A stale bearer must not turn its
      // answer into a session refresh or hide the tenant's sign-in doorway.
      resolveTenantHost(hostname),
  }, queryClient)
}

/**
 * The ids of the team this hostname opens for the caller. Requires a session;
 * null without one, for a team they are not in, and on an organisation's
 * address where they have no team or several.
 *
 * It runs as soon as a usable bearer exists, beside the startup `/me` rather
 * than after it, on the session's own client: the content generation that
 * `/me` activates must not abort it (`createSessionReadClient`). Every session
 * boundary still drops its answer (`clearPrivateSessionQueries`).
 *
 * The team an address opened for a person is remembered per (origin, team
 * path, person) and seeded into the cache when that person is known, so a
 * return visit mounts without waiting for the read; the read still runs behind
 * the seed and its answer replaces it. A seed is never written over an answer
 * already in the cache — a redeemed handoff's `tenantTeam` is the server's own.
 */
export const useTenantTeam = (enabled: boolean, userId: string | null) => {
  const { admission, refreshAccessToken, sessionMode, token } = useAuthSession()
  const queryClient = useSessionQueryClient()
  const hostname = typeof window === 'undefined' ? '' : window.location.hostname
  const slug = currentTeamPath().slice(1) || null
  const queryKey = tenantHostKeys.team(hostname, slug)
  const address = userId && typeof window !== 'undefined'
    ? { origin: window.location.origin, slug, userId } : null
  const allowed = couldBeTenantHost(hostname)

  if (address && allowed && queryClient.getQueryData(queryKey) === undefined) {
    const remembered = readTenantTeamAnswer(address)
    if (remembered) {
      queryClient.setQueryData(queryKey, { team: remembered.team }, { updatedAt: remembered.savedAt })
      // Fresh forever by policy, so mark the seed stale: the read runs once.
      queryClient.getQueryCache().find({ queryKey, exact: true })?.invalidate()
    }
  }

  const query = useQuery({
    queryKey,
    enabled: enabled && allowed,
    staleTime: Infinity,
    gcTime: Infinity,
    // An unavailable resolver is different from a verified no-team answer.
    // Bounded jittered retries recover transient 502/503/504 and network drops
    // during rolling deploys without surfacing unavailable prematurely.
    retry: shouldRetryTenantHostError,
    retryDelay: tenantHostRetryDelay,
    placeholderData: keepPreviousData,
    queryFn: () => {
      const renew = () => refreshAccessToken({ mode: sessionMode, token })
      return createSessionReadClient(token, renew, admission, renewExpiredBearer(sessionMode, renew))
        .get<{ team: TenantTeam | null }>(tenantTeamQuery(hostname, slug))
    },
  }, queryClient)

  const answeredTeam = query.isSuccess && !query.isPlaceholderData ? query.data.team : undefined
  const forgetOnError = query.isError && shouldForgetTenantTeamAnswer(query.error)
  const addressKey = address ? JSON.stringify([address.origin, address.slug, address.userId]) : null
  useEffect(() => {
    if (!address) return
    if (forgetOnError) forgetTenantTeamAnswer(address)
    else if (answeredTeam) rememberTenantTeamAnswer(address, answeredTeam, query.dataUpdatedAt)
    // `address` is rebuilt every render; `addressKey` is its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressKey, answeredTeam, forgetOnError, query.dataUpdatedAt])

  return query
}

/**
 * Where a team lives, as a URL, or null.
 *
 * Null means that no address was returned. Unavailable reads throw so a caller
 * can offer retry without treating an outage as a verified absence.
 */
export const fetchTeamHostUrl = async (
  apiClient: { get: <T>(path: string) => Promise<T> },
  teamId: string,
  options: { throwOnError?: boolean } = {},
): Promise<string | null> => {
  try {
    const { url } = await apiClient.get<{ url: string | null }>(
      `/api/hosts/address?teamId=${encodeURIComponent(teamId)}&shape=path`,
    )
    return url ?? null
  } catch (error) {
    if (options.throwOnError) throw error
    return null
  }
}
