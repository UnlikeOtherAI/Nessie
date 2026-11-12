import { readPushSource, type PushAuthorityTarget } from './push-source-authority.js'
import type { PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId, resolveKnowledgeSpaceTeamId, projectOwningTeamId } from '@nessie/db'
import { AuthorizedActionContextSchema, isAdminRole, UoaSessionIdentitySchema,
  type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { resolveLiveEntitlementDecision, canUserReadDisclosureBasis,
  resolveDisclosureViewer, prepareActorHumanAuthority, AgentAccessUnavailableError,
  type HumanAuthorityAdmission, type LiveEntitlements } from '@nessie/runtime'
import { canReadExecutorHostSession } from '@nessie/executor-manage'
import { canReadKnowledgePageVersion, canReadSpace, loadSpaceViewer } from '@nessie/knowledge'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import type { PushSurfaceTarget } from './push-surface-presence.js'

export type PushRecipientContext = {
  actionSource?: { kind: 'webpush'; id: string; digest: string }
  organizationId: string
  userId: string
  teamId: string | null
  uoaIdentity?: UoaSessionIdentity
  entitlements: Exclude<LiveEntitlements, { kind: 'denied' }>
  organizationRole: string
  recheckBy: Date | null
  personName(userId: string): Promise<string | null>
}
export type PushAuthorityDeps = {
  humanAuthorityAdmission?: HumanAuthorityAdmission
  personDisplays?: LivePersonDisplayResolver
}
export type PushEndpointReference = {
  actionSource?: { kind: 'webpush'; id: string; digest: string }
  id: string; userId: string; organizationId: string; uoaIdentity: unknown; inactiveAt: Date | null
}
export type PushRecipientInput = PushAuthorityDeps & {
  prisma: PrismaClient
  organizationId: string
  surface: PushSurfaceTarget
  /** Exact product source team for a generic health notification. */
  authorityTeamId?: string | null
  authorityTarget?: PushAuthorityTarget
  messageId?: string | null
  knowledgePageId?: string | null
}

/** A definitive refusal skips one endpoint; a dependency outage defers the job. */
export class PushRecipientDeniedError extends Error {}

const surfaceTeam = async (input: PushRecipientInput): Promise<string | null> => {
  const { prisma, surface, organizationId } = input
  if (surface.kind === 'channel') return resolveChannelOwningTeamId(prisma,
    { channelId: surface.channelId, organizationId })
  if (surface.kind === 'project_board') return projectOwningTeamId(prisma, surface.projectId)
  if (surface.kind === 'knowledge_space') return resolveKnowledgeSpaceTeamId(prisma,
    { spaceId: surface.spaceId, organizationId })
  return input.authorityTeamId ?? null
}

const mayReadSurface = async (input: PushRecipientInput, context: PushRecipientContext): Promise<boolean> => {
  const { prisma, surface, organizationId } = input
  if (surface.kind === 'channel') {
    const channel = await prisma.channel.findFirst({ where: { id: surface.channelId, organizationId, deletedAt: null },
      select: { visibility: true, type: true, members: { where: { userId: context.userId }, select: { id: true } } } })
    if (!channel || (channel.members.length === 0 && (channel.type === 'dm' || channel.visibility !== 'public'))) return false
  } else if (surface.kind === 'project_board') {
    const project = await prisma.project.findFirst({ where: { id: surface.projectId, organizationId, deletedAt: null },
      select: { visibility: true, members: { where: { userId: context.userId }, select: { userId: true } } } })
    if (!project || !(project.visibility === 'public' || project.members.length
      || isAdminRole(context.organizationRole))) return false
  } else if (surface.kind === 'knowledge_space') {
    const space = await prisma.knowledgeSpace.findFirst({ where: { id: surface.spaceId, organizationId },
      include: { members: true } })
    if (!space) return false
    const viewer = await loadSpaceViewer(prisma, organizationId, { actorId: context.userId, actorType: 'user' },
      { teamId: context.teamId, liveEntitlements: context.entitlements })
    if (!canReadSpace({ ...space,
      memberAgentIds: space.members.flatMap(member => member.agentId ? [member.agentId] : []),
      memberUserIds: space.members.flatMap(member => member.userId ? [member.userId] : []),
    }, viewer)) return false
    if (input.knowledgePageId) {
      const page = await prisma.knowledgePage.findFirst({ where: { id: input.knowledgePageId,
        spaceId: space.id, organizationId, status: 'published', deletedAt: null },
      select: { versions: { select: {
        basisScopes: { select: { scopeId: true, scopeType: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
      } } } })
      if (!page) return false
      const disclosureViewer = await resolveDisclosureViewer(prisma, organizationId, context.userId,
        { teamId: context.teamId, liveEntitlements: context.entitlements, uoaIdentity: context.uoaIdentity })
      if (!page.versions.every(version => canReadKnowledgePageVersion(version, disclosureViewer))) return false
    }
  } else if (!input.authorityTeamId && !input.authorityTarget && surface.kind === 'ops_usage'
    && !isAdminRole(context.organizationRole)) return false
  // A source with no team is organization-wide only when explicitly defined as
  // operational usage. A missing trigger/source binding cannot widen its scope.
  if (!context.teamId && surface.kind !== 'ops_usage') return false
  if (!input.messageId) return true
  const message = await prisma.message.findFirst({
    where: { id: input.messageId, thread: { channel: { organizationId } } },
    select: { id: true, agentId: true, thread: { select: { channelId: true } }, deletedAt: true,
      basisScopes: { select: { scopeId: true, scopeType: true } },
      disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } } } })
  return Boolean(message && !message.deletedAt && message.thread.channelId
    && surface.kind === 'channel' && message.thread.channelId === surface.channelId
    && await canUserReadDisclosureBasis(prisma, {
    agentId: message.agentId, basis: message.basisScopes, channelId: message.thread.channelId,
    messageId: message.id, disclosureSources: message.disclosureSources, organizationId,
    userId: context.userId, liveEntitlements: context.entitlements, uoaIdentity: context.uoaIdentity,
    humanAuthorityAdmission: input.humanAuthorityAdmission,
  }))
}

/** Called immediately before each provider attempt, using this endpoint's own
 * captured proof. An author's credentials and later product-account links are
 * never sources of recipient authority.
 */
export const admitPushRecipient = async (
  input: PushRecipientInput, endpoint: PushEndpointReference,
): Promise<PushRecipientContext> => {
  const deny = (): never => { throw new PushRecipientDeniedError() }
  if (endpoint.inactiveAt || endpoint.organizationId !== input.organizationId) return deny()
  const organization = await input.prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return deny()
  const source = input.authorityTarget
    ? await readPushSource(input.prisma, input.organizationId, endpoint.userId, input.authorityTarget) : undefined
  if (source === null || source && !source.allowed) return deny()
  let teamId = source?.teamId ?? await surfaceTeam(input)
  // A configured source with a missing team never becomes organization-wide.
  if (source && !source.teamId && input.authorityTarget?.kind !== 'budget') return deny()
  const parsed = UoaSessionIdentitySchema.safeParse(endpoint.uoaIdentity)
  const identity = parsed.success ? parsed.data : undefined
  let entitlements: PushRecipientContext['entitlements']
  let organizationRole: string
  let recheckBy: Date | null = null
  let actorContext: AuthorizedActionContext | undefined
  if (organization.externalOrgId) {
    if (!identity?.assuranceCredentialId || identity.organizationId !== organization.externalOrgId) return deny()
    const team = await input.prisma.team.findFirst({ where: { externalOrgId: organization.externalOrgId,
      externalTeamId: identity.teamId, project: { organizationId: input.organizationId }, systemManaged: false },
    select: { id: true } })
    if (!team || teamId && team.id !== teamId) return deny()
    teamId = team.id
    if (!input.humanAuthorityAdmission) throw new HumanAuthorityDeferredError('unavailable')
    const original = { organizationId: input.organizationId, teamId, userId: endpoint.userId, uoaIdentity: identity }
    // Session access consumes a prepared actor. Prepare this endpoint once,
    // instead of reconstructing authority from the alert author or a later login.
    const prepared = input.authorityTarget?.kind === 'executor_session'
      ? await prepareActorHumanAuthority(input.humanAuthorityAdmission, AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: endpoint.userId },
        tenant: { organizationId: input.organizationId, teamId },
        actionContext: { requestId: `session-alert-push:${endpoint.id}`, uoaIdentity: identity },
      }), { fresh: true }) : undefined
    const decision = prepared?.decision ?? await input.humanAuthorityAdmission(original)
    actorContext = prepared?.actorContext
    if (decision.status === 'unavailable') {
      throw new HumanAuthorityDeferredError('unavailable')
    }
    if (decision.status !== 'allowed') return deny()
    if (input.authorityTarget?.kind === 'executor_session' && !actorContext) return deny()
    if (!decision.recheckBy || decision.recheckBy.getTime() <= Date.now()) {
      throw new HumanAuthorityDeferredError('unavailable')
    }
    recheckBy = decision.recheckBy
    entitlements = decision.entitlements
    if (entitlements.kind !== 'uoa') return deny()
    organizationRole = entitlements.organizationRole
  } else {
    if (identity) return deny()
    const decision = await resolveLiveEntitlementDecision(input.prisma,
      { organizationId: input.organizationId, userId: endpoint.userId })
    if (decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'local') return deny()
    entitlements = decision.entitlements
    const membership = await input.prisma.organizationMember.findFirst({ where: {
      organizationId: input.organizationId, userId: endpoint.userId, deactivatedAt: null, user: { uoaSub: null },
    }, select: { role: true } })
    if (!membership?.role) return deny()
    if (teamId && !await input.prisma.teamMember.findFirst({
      where: { teamId, userId: endpoint.userId,
      team: { externalOrgId: null, externalTeamId: null, project: { organizationId: input.organizationId } } },
    select: { id: true } })) return deny()
    organizationRole = membership.role
  }
  if (source?.requiresAdmin && !isAdminRole(organizationRole)) return deny()
  if (input.authorityTarget?.kind === 'executor_session') {
    try {
      if (!teamId || !await canReadExecutorHostSession(input.prisma, {
        organizationId: input.organizationId, userId: endpoint.userId, teamId,
        executorId: input.authorityTarget.executorId, sessionId: input.authorityTarget.sessionId, actorContext,
      })) return deny()
    } catch (error) {
      if (error instanceof AgentAccessUnavailableError) throw new HumanAuthorityDeferredError('unavailable')
      throw error
    }
  }
  const context: PushRecipientContext = { actionSource: endpoint.actionSource,
    organizationId: input.organizationId, userId: endpoint.userId,
    teamId, entitlements, organizationRole, recheckBy, ...(identity ? { uoaIdentity: identity } : {}),
    personName: async userId => {
      if (!teamId) return null
      if (entitlements.kind === 'local') {
        const person = await input.prisma.user.findFirst({ where: { id: userId, uoaSub: null,
          teamMembers: { some: { teamId } }, organizationMembers: { some: {
            organizationId: input.organizationId, deactivatedAt: null,
          } } }, select: { displayName: true } })
        return person?.displayName ?? null
      }
      if (!input.personDisplays) throw new HumanAuthorityDeferredError('unavailable')
      try {
        const people = await input.personDisplays.resolve(input.prisma, { organizationId: input.organizationId,
          teamId, identity, userIds: [userId] })
        return people.find(person => person.userId === userId)?.displayName ?? null
      } catch { throw new HumanAuthorityDeferredError('unavailable') }
    } }
  if (!await mayReadSurface(input, context)) return deny()
  return context
}
