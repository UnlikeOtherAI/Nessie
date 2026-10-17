import { canReadExecutorStatus } from '@nessie/executor-manage'
import type { PrismaClient } from '@prisma/client'
import { isAgentVisibleToUser } from '@nessie/team-admin'
import { isSelectedTeam } from '@nessie/db'
import { resolveLiveEntitlements, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { isAdminRole, type UoaSessionIdentity } from '@nessie/schemas'

export type DocumentDeliveryIdentity = {
  organizationId: string; userId: string; teamId?: string; uoaIdentity?: UoaSessionIdentity
}

/**
 * The entitlement questions the realtime hub asks again at delivery time.
 *
 * A socket is one request. `authenticateRequest` was hardened so revocation
 * takes effect on the next request rather than at token expiry, which for a
 * WebSocket or an SSE stream means: never. So subscription-time authorization
 * is only half the rule — every scope a connection holds is re-asked on the way
 * out, and an opaque id is never an entitlement.
 *
 * Channel and dashboard scopes already worked this way. Organization, agent and
 * thread-stream scopes did not: a deactivated member kept a live org-scoped
 * feed, and a person removed from a private channel kept that channel's thread
 * stream, until they happened to disconnect.
 */
export type RealtimeDeliveryEntitlements = {
  /** Document delivery retains its original session proof independently of other lanes. */
  canAccessDocumentOrganization?: (input: DocumentDeliveryIdentity) => Promise<boolean>
  canAccessExecutorEvent?: (input: {
    executorId: string; organizationId: string; teamId?: string; userId: string
  }) => Promise<boolean>
  canAccessAgentEvent: (input: {
    agentId: string
    organizationId: string
    userId: string
  }) => Promise<boolean>
  /**
   * May this person still read this knowledge page? The document lane's
   * equivalent of the channel question, asked on every event through the same
   * 5 s memo — the lane holds a socket open for as long as a pane is open, so
   * subscription-time authorization alone would let a reader removed from the
   * space keep receiving a live spreadsheet.
   *
   * Implemented in `hub.ts` (`loadSpaceViewer` + `canReadSpace` + the
   * every-version-readable check) rather than here, because those live in
   * `@nessie/knowledge` and this module is the shared entitlement vocabulary.
   */
  canAccessKnowledgePage?: (input: {
    pageId: string
    organizationId: string
    userId: string
    teamId?: string
    uoaIdentity?: UoaSessionIdentity
  }) => Promise<boolean>
  canAccessOrganizationEvent: (input: {
    organizationId: string
    userId: string
  }) => Promise<boolean>
  canAccessTeamEvent?: (input: {
    organizationId: string; teamId: string; selectedTeamId?: string;
    userId: string; uoaIdentity?: UoaSessionIdentity
  }) => Promise<boolean>
  resolveThreadChannelId: (threadId: string) => Promise<string | null>
}

/**
 * Memoize an async predicate for `ttlMs`.
 *
 * The re-check has to be cheap enough to run on the hottest lane in the system:
 * a thread SSE stream emits one `stream.delta` per model token, so an
 * unmemoized membership query would be one round trip per token. A short window
 * keeps the worst-case exposure after a revocation to that window — bounded,
 * and far shorter than the connection lifetimes it replaces — while collapsing
 * a burst of hundreds of events into a single query. Pending callers share the
 * same question only within its issuance window. Expired answers cannot admit
 * delivery or replace a newer verdict; rejected questions may retry.
 */
export const REALTIME_ENTITLEMENT_TTL_MS = 5_000

export const createEntitlementGate = <TKey extends string>(
  load: (key: TKey) => Promise<boolean>,
  options: { now?: () => number; ttlMs?: number } = {},
): ((key: TKey) => Promise<boolean>) => {
  const ttlMs = options.ttlMs ?? REALTIME_ENTITLEMENT_TTL_MS
  const now = options.now ?? Date.now
  const cache = new Map<TKey, { allowed: Promise<boolean>; expiresAt: number }>()

  return async (key: TKey): Promise<boolean> => {
    const cached = cache.get(key)
    const at = now()
    if (cached && cached.expiresAt > at) {
      return cached.allowed
    }
    const expiresAt = at + ttlMs
    const allowed: Promise<boolean> = Promise.resolve().then(() => load(key)).then(
      (value) => cache.get(key)?.allowed === allowed && expiresAt > now() && value,
      (error: unknown) => {
        if (cache.get(key)?.allowed === allowed) cache.delete(key)
        throw error
      },
    )
    cache.set(key, { allowed, expiresAt })
    return allowed
  }
}

const canAccessLocalTeam = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; userId: string
}): Promise<boolean> => {
  const team = await prisma.team.findFirst({ where: { id: input.teamId, systemManaged: false,
    project: { organizationId: input.organizationId } }, select: { id: true } })
  if (!team) return false
  const member = await prisma.organizationMember.findUnique({ where: {
    organizationId_userId: { organizationId: input.organizationId, userId: input.userId },
  }, select: { role: true } })
  if (isAdminRole(member?.role)) return true
  return await prisma.teamMember.count({ where: { teamId: input.teamId,
    userId: input.userId } }) > 0
}

/**
 * The production predicates, read live from Postgres.
 *
 * Organization membership is the deactivation gate: `services/users.ts` clears
 * refresh families and auth sessions on deactivation but closes no socket, so
 * this row is the only thing standing between a deactivated person and the
 * feed they already hold.
 */
export const createRealtimeDeliveryEntitlements = (
  prisma: PrismaClient,
  deps: ResolveLiveEntitlementsDeps = {},
): RealtimeDeliveryEntitlements => ({
  canAccessDocumentOrganization: async (input) => {
    if (!isSelectedTeam(input.teamId)) return false
    const live = await resolveLiveEntitlements(prisma, input, deps)
    return live.kind === 'local' || live.kind === 'uoa' && live.teamIds.includes(input.teamId)
  },
  canAccessExecutorEvent: (input) => canReadExecutorStatus(prisma, input),
  // A connection does not carry its selected team yet, so an agent's events
  // are judged in that agent's own team (docs/standards/team-model.md).
  canAccessAgentEvent: async (input) => {
    const agent = await prisma.agent.findFirst({
      where: { id: input.agentId, organizationId: input.organizationId },
      select: { teamId: true },
    })
    return isAgentVisibleToUser(prisma, { ...input, teamId: agent?.teamId ?? null })
  },
  canAccessOrganizationEvent: async (input) =>
    (await prisma.organizationMember.count({
      where: {
        deactivatedAt: null,
        organizationId: input.organizationId,
        userId: input.userId,
      },
    })) > 0,
  canAccessTeamEvent: async (input) => {
    if (!input.selectedTeamId || input.teamId !== input.selectedTeamId) return false
    const live = await resolveLiveEntitlements(prisma, {
      organizationId: input.organizationId, userId: input.userId,
      // A human stream retains the identity proved at admission. A durable
      // subject link cannot manufacture that missing request/session proof.
      ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    }, deps)
    if (live.kind === 'uoa') return live.teamIds.includes(input.teamId)
    if (live.kind !== 'local') return false
    return canAccessLocalTeam(prisma, input)
  },
  // A thread never moves between channels, so the owning channel is resolved
  // once per connection; it is the entitlement on that channel that is re-asked.
  resolveThreadChannelId: async (threadId) =>
    (
      await prisma.thread.findUnique({
        select: { channelId: true },
        where: { id: threadId },
      })
    )?.channelId ?? null,
})
