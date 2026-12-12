import { canReadExecutorStatus, canReadExecutorSession } from '@nessie/executor-manage'
import type { PrismaClient } from '@prisma/client'
import { isAgentVisibleToUser } from '@nessie/team-admin'
import { approvalAudienceWhere } from '../services/approval-visibility.js'
import { channelInTeamWhere, isSelectedTeam, memberCanUseTeamSection } from '@nessie/db'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, isAdminRole, type ConfigurableTeamSection, type UoaSessionIdentity } from '@nessie/schemas'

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
  canAccessSection?: (reader: DocumentDeliveryIdentity, section: ConfigurableTeamSection) => Promise<boolean>
  canAccessCallInviteEvent?: (input: DocumentDeliveryIdentity & { callId: string; inviteeId: string }) =>
    Promise<boolean>
  /** Document delivery retains its original session proof independently of other lanes. */
  canAccessDocumentOrganization?: (input: DocumentDeliveryIdentity) => Promise<boolean>
  canAccessApprovalEvent?: (input: DocumentDeliveryIdentity & { approvalId: string }) => Promise<boolean>
  canAccessExecutorEvent?: (input: DocumentDeliveryIdentity & { executorId: string }) => Promise<boolean>
  canAccessExecutorSessionEvent?: (input: DocumentDeliveryIdentity & {
    executorId: string; sessionId: string
  }) => Promise<boolean>
  canAccessAgentEvent: (input: {
    agentId: string
    organizationId: string
    userId: string
    teamId?: string
    uoaIdentity?: UoaSessionIdentity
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
    teamId?: string
    uoaIdentity?: UoaSessionIdentity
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
 * a burst of hundreds of events into a single query.
 */
export const REALTIME_ENTITLEMENT_TTL_MS = 5_000

export const createEntitlementGate = <TKey extends string>(
  load: (key: TKey) => Promise<boolean>,
  options: { now?: () => number; ttlMs?: number } = {},
): ((key: TKey) => Promise<boolean>) => {
  const ttlMs = options.ttlMs ?? REALTIME_ENTITLEMENT_TTL_MS
  const now = options.now ?? Date.now
  const cache = new Map<TKey, { allowed: boolean; expiresAt: number }>()

  return async (key: TKey): Promise<boolean> => {
    const cached = cache.get(key)
    const at = now()
    if (cached && cached.expiresAt > at) {
      return cached.allowed
    }
    const allowed = await load(key)
    cache.set(key, { allowed, expiresAt: at + ttlMs })
    return allowed
  }
}

const localTeamRole = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; userId: string
}): Promise<string | null> => {
  const team = await prisma.team.findFirst({ where: { id: input.teamId, systemManaged: false,
    project: { organizationId: input.organizationId } }, select: { id: true } })
  if (!team) return null
  const member = await prisma.organizationMember.findUnique({ where: {
    organizationId_userId: { organizationId: input.organizationId, userId: input.userId },
  }, select: { role: true, deactivatedAt: true, user: { select: { uoaSub: true } } } })
  if (!member?.role || member.deactivatedAt !== null || member.user.uoaSub !== null) return null
  if (isAdminRole(member.role)) return member.role
  const inTeam = await prisma.teamMember.count({ where: { teamId: input.teamId, userId: input.userId } })
  return inTeam > 0 ? member.role : null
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
  humanAuthority?: HumanAuthorityAdmission,
): RealtimeDeliveryEntitlements => {
  const admitted = async (input: DocumentDeliveryIdentity, fresh = false): Promise<boolean> => {
    const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
      select: { externalOrgId: true } })
    if (!organization) return false
    if (!organization.externalOrgId) return !input.uoaIdentity
    if (!humanAuthority || !isSelectedTeam(input.teamId)) return false
    const scope = { ...input, teamId: input.teamId }
    const decision = fresh
      ? (await humanAuthority.prepare(scope, { fresh: true })).decision
      : await humanAuthority(scope)
    return decision.status === 'allowed'
  }
  return {
  canAccessSection: async (reader, section) => isSelectedTeam(reader.teamId)
    && memberCanUseTeamSection(prisma, reader.teamId, reader.userId, section),
  canAccessCallInviteEvent: async (input) => {
    if (!isSelectedTeam(input.teamId) || !await admitted(input, true)) return false
    const { organizationId, teamId, userId, inviteeId } = input
    if (!input.uoaIdentity && !await localTeamRole(prisma, { organizationId, teamId, userId })) return false
    // Old and current envelopes carry only a call ID. Resolve the current room
    // and audience from the call, even for a live event on an open connection.
    return await prisma.call.count({ where: {
      id: input.callId,
      ...(userId === inviteeId ? {} : { startedById: userId }),
      participants: { some: { userId: inviteeId, inviteState: { not: null } } },
      channel: { ...channelInTeamWhere(teamId), organizationId, deletedAt: null, members: { some: { userId } } },
    } }) === 1
  },
  canAccessApprovalEvent: async (input) => {
    if (!isSelectedTeam(input.teamId)) return false
    const scope = { organizationId: input.organizationId, userId: input.userId, teamId: input.teamId }
    let role: string | null
    if (input.uoaIdentity) {
      const decision = await humanAuthority?.({ ...scope, uoaIdentity: input.uoaIdentity })
      if (decision?.status !== 'allowed' || decision.entitlements.kind !== 'uoa') return false
      role = decision.entitlements.organizationRole
    } else {
      if (!await admitted(input)) return false
      role = await localTeamRole(prisma, scope)
      if (!role) return false
    }
    return await prisma.approvalRequest.count({
      where: {
        id: input.approvalId,
        organizationId: scope.organizationId,
        AND: [approvalAudienceWhere(scope.userId, scope.teamId, isAdminRole(role))],
      },
    }) === 1
  },
  canAccessExecutorSessionEvent: async (input) => {
    if (!isSelectedTeam(input.teamId)) return false
    const original = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: input.userId },
      tenant: { organizationId: input.organizationId, teamId: input.teamId },
      actionContext: { requestId: 'executor-session-realtime', uoaIdentity: input.uoaIdentity } })
    const actor = input.uoaIdentity && humanAuthority
      ? (await prepareActorHumanAuthority(humanAuthority, original, { fresh: true })).actorContext : original
    if (!actor) return false
    return canReadExecutorSession(prisma, actor, { executorId: input.executorId, sessionId: input.sessionId })
  },
  canAccessDocumentOrganization: async (input) => {
    if (!isSelectedTeam(input.teamId)) return false
    return admitted(input)
  },
  canAccessExecutorEvent: async (input) => {
    if (!await admitted(input)) return false
    let actorContext
    if (input.uoaIdentity) {
      if (!humanAuthority) return false
      const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: input.userId },
        tenant: { organizationId: input.organizationId, teamId: input.teamId },
        actionContext: { requestId: 'executor-realtime', uoaIdentity: input.uoaIdentity } })
      actorContext = (await prepareActorHumanAuthority(humanAuthority, actor)).actorContext
      if (!actorContext) return false
    }
    return canReadExecutorStatus(prisma, { ...input, actorContext })
  },
  canAccessAgentEvent: async (input) => {
    if (!await admitted(input)) return false
    return isAgentVisibleToUser(prisma, { ...input, teamId: input.teamId ?? null,
      uoaMembershipVerified: Boolean(input.uoaIdentity) })
  },
  canAccessOrganizationEvent: async (input) => await admitted(input) &&
    (Boolean(input.uoaIdentity) || (await prisma.organizationMember.count({
      where: {
        deactivatedAt: null,
        organizationId: input.organizationId,
        userId: input.userId,
      },
    })) > 0),
  canAccessTeamEvent: async (input) => {
    if (!input.selectedTeamId || input.teamId !== input.selectedTeamId) return false
    if (!await admitted(input)) return false
    if (input.uoaIdentity) return true
    return Boolean(await localTeamRole(prisma, input))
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
  }
}
