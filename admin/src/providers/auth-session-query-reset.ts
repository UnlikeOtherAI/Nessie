import type { MeResponse } from '@nessie/schemas'
import type { SessionPayload } from '@nessie/client-core'
import type { QueryClient } from '@tanstack/react-query'
import { authKeys } from '../facades/auth/keys'
import { tenantHostKeys } from '../facades/team/keys'
import { isSameMeResponse } from './me-response-identity'

/**
 * Provider discovery and hostname resolution are public. The router's basename
 * depends on hostname resolution, so removing it would unmount session recovery.
 * This document's API origin is fixed by the Vite build (getBaseUrl); a new
 * server/host loads a new document and QueryClient, not this retained entry.
 */
export const clearPrivateSessionQueries = async (client: QueryClient): Promise<void> => {
  const privateQuery = ({ queryKey }: { queryKey: readonly unknown[] }) => {
    const providers = queryKey.length === authKeys.providers.length
      && authKeys.providers.every((part, index) => queryKey[index] === part)
    // The authenticated team query has additional segments and is always cleared.
    const publicHost = queryKey.length === 2 && queryKey[0] === tenantHostKeys.resolve('')[0]
      && typeof queryKey[1] === 'string'
    return !providers && !publicHost
  }
  await client.cancelQueries({ predicate: privateQuery }).catch(() => undefined)
  client.removeQueries({ predicate: privateQuery })
  client.getMutationCache().clear()
}

type TenantQueryResetInput = {
  entitlementKey?: (me: MeResponse) => string
  readCurrentMe: () => MeResponse | null
  resetTenantQueries: () => Promise<void>
}

type CurrentSessionSnapshotInput<Snapshot> = {
  fetchSession: (token: string | null) => Promise<Snapshot>
  readCurrentToken: () => string | null
}

export const hasSessionBoundaryChanged = (
  current: MeResponse | null,
  next: MeResponse,
): boolean => Boolean(
  current
  && (
    current.user.id !== next.user.id
    || current.context.organizationId !== next.context.organizationId
    || current.context.projectId !== next.context.projectId
    || current.context.teamId !== next.context.teamId
  )
)

/**
 * Profile mutations are issued under one access-token context but complete
 * outside the session mutation queue. Accept their full `/me` response only
 * while that exact user and tenant context is still current; otherwise a late
 * response could restore the previous team over a newly switched token.
 */
export const isCurrentSessionResponse = (
  current: MeResponse | null,
  response: MeResponse,
): boolean => Boolean(current && !hasSessionBoundaryChanged(current, response))

/** Live /me echoes obey the same entitlement fence as token renewal. */
export const createLiveMeResponseApplier = (input: {
  readCurrentMe: () => MeResponse | null
  readCurrentToken: () => string | null
  beforeApply: (payload: Pick<SessionPayload, 'me'>) => Promise<void>
  commit: (me: MeResponse) => void
}) => {
  let revision = 0
  let pendingBoundary: Promise<void> | null = null
  return async (nextMe: MeResponse): Promise<void> => {
    const current = input.readCurrentMe()
    if (!isCurrentSessionResponse(current, nextMe)) return
    if (!pendingBoundary && isSameMeResponse(current, nextMe)) return
    const request = ++revision
    const token = input.readCurrentToken()
    const isFresh = () => request === revision && token === input.readCurrentToken()
      && current === input.readCurrentMe()
    const boundary = pendingBoundary
      ? pendingBoundary.then(() => isFresh() ? input.beforeApply({ me: nextMe }) : undefined)
      : input.beforeApply({ me: nextMe })
    pendingBoundary = boundary
    try { await boundary } finally { if (pendingBoundary === boundary) pendingBoundary = null }
    if (!isFresh()) return
    input.commit(nextMe)
  }
}

/**
 * Startup restoration may overlap a proactive refresh. A snapshot fetched with
 * the old bearer must not overwrite the session that won that mutation race.
 */
export const fetchCurrentSessionSnapshot = async <Snapshot>(
  input: CurrentSessionSnapshotInput<Snapshot>,
): Promise<Snapshot | null> => {
  const requestedToken = input.readCurrentToken()
  const snapshot = await input.fetchSession(requestedToken)
  return input.readCurrentToken() === requestedToken ? snapshot : null
}

/**
 * Cancel and discard tenant-owned queries before a replacement session is
 * exposed to React. This also covers ordinary refreshes after another tab has
 * rotated the shared cookie into a different team.
 */
export const createSessionQueryBoundary = (
  input: TenantQueryResetInput,
): {
  beforeApply: (payload: Pick<SessionPayload, 'me'>) => Promise<void>
  clear: () => Promise<void>
} => ({
  beforeApply: async (payload) => {
    const current = input.readCurrentMe()
    const entitlementsChanged = current && input.entitlementKey
      && input.entitlementKey(current) !== input.entitlementKey(payload.me)
    if (!hasSessionBoundaryChanged(current, payload.me) && !entitlementsChanged) return
    await input.resetTenantQueries()
  },
  clear: input.resetTenantQueries,
})

/** Live in-memory admission fingerprint. Never serialize this into browser storage. */
export const sessionEntitlementKey = (baseUrl: string, me: MeResponse): string => JSON.stringify([
  baseUrl,
  me.user.id,
  me.context.organizationId,
  me.context.projectId,
  me.context.teamId,
  [...me.user.roleIds].sort(),
  me.context.allowedSections?.slice().sort(),
  me.user.superAdmin,
  (me.memberships ?? []).map((membership) => [
    membership.organizationId,
    membership.role,
    membership.projects.map((project) => [
      project.projectId, project.teams.map((team) => [team.teamId, team.organizationWide ?? false]).sort(),
    ]).sort(),
  ]).sort(),
])
