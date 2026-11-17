import { knowledgeFactsMatchReader, type KnowledgeUserReadFacts } from './knowledge-user-read-facts.js'
import type { PrismaClient } from '@prisma/client'
import { agentBoundProjectWhere, channelInTeamWhere, listVisibleAgentIdsForUser, projectInTeamWhere, type VisibleAgentWhereInput } from '@nessie/db'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { consumeActorHumanAuthority } from './actor-human-authority.js'
import { projectContentReadLevel } from './project-read-policy.js'
import type { BasisScopeRow, DisclosureViewer } from './disclosure-predicate.js'
import { resolveMailboxDisclosureScopes, projectMailboxDisclosureScopes } from './mailbox-disclosure-scopes.js'
import {
  resolveLiveEntitlements,
  type LiveEntitlements,
} from './uoa-live-entitlements.js'

// A viewer may carry its reader's existing application context in this process.
// Serialization removes it; it never stores a roster or creates another factory.
const readerActor = Symbol('nessie.disclosure-reader-actor')
export const disclosureReaderActorOf = (viewer: DisclosureViewer): AuthorizedActionContext | undefined =>
  (viewer as DisclosureViewer & { [readerActor]?: AuthorizedActionContext })[readerActor]

/** The small Prisma surface shared by disclosure readers and push delivery. */
export type DisclosureAccessPrisma = Pick<PrismaClient,
  | 'agent'
  | 'channel'
  | 'channelMember'
  | 'disclosureGrant'
  | 'organization'
  | 'organizationMember'
  | 'user'
  | 'productAccountLink'
  | 'project'
  | 'projectMember'
  | 'scopeDisclosureGrant'
  | 'team'
  | 'teamMember'>

export type DisclosureViewerAuthority = {
  userReadFacts?: KnowledgeUserReadFacts
  /** Exact visible-agent facts already read for this same admitted reader and selected team. */
  visibleAgents?: { scope: VisibleAgentWhereInput; ids: readonly string[] }
  sourceActor?: AuthorizedActionContext
  /** Material being read: resolve its exact mail audiences without listing whole inboxes. */
  requiredScopes?: readonly BasisScopeRow[]
  agentId?: string
  allowStoredUoaIdentity?: boolean
  /**
   * The selected team: a request's `tenant.teamId`, the owning team of a run's
   * channel. A person's reach is resolved inside it alone, never as the union
   * of every team they are in (docs/standards/team-model.md). Null leaves only
   * the person's own and the organisation's scopes.
   */
  teamId: string | null
  /**
   * One fresh entitlement may serve several reads in the same request. It is
   * accepted only for the exact human and organization it was resolved for.
   */
  liveEntitlements?: LiveEntitlements
  uoaIdentity?: UoaSessionIdentity
}

export const liveEntitlementsMatchReader = (
  entitlements: LiveEntitlements,
  organizationId: string,
  userId: string,
  teamId?: string | null,
): boolean => entitlements.kind !== 'denied'
  && entitlements.organizationId === organizationId
  && entitlements.userId === userId
  && (!teamId || entitlements.kind !== 'uoa' || entitlements.teamIds.includes(teamId))

/**
 * An agent has only its product bindings and configured hierarchy, inside the
 * team it is working in.
 */
const agentScopes = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  agentId: string,
  teamId: string | null,
): Promise<DisclosureViewer> => {
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, organizationId },
    select: {
      id: true,
      projectId: true,
      teamId: true,
      bindings: teamId
        ? { where: { channel: { ...channelInTeamWhere(teamId), deletedAt: null } }, select: { channelId: true } }
        : { where: { channelId: { in: [] } }, select: { channelId: true } },
    },
  })
  if (!agent) return { kind: 'denied' }
  const projects = teamId ? await prisma.project.findMany({
    where: { organizationId, ...agentBoundProjectWhere(agentId, teamId) }, select: { id: true },
  }) : []
  const ownTeam = teamId !== null && agent.teamId === teamId
  return {
    agentId,
    kind: 'agent',
    teamId,
    scopes: [
      ...agent.bindings.map((binding) => ({ scopeId: binding.channelId, scopeType: 'channel' })),
      ...(ownTeam ? [{ scopeId: teamId, scopeType: 'team' }] : []),
      ...projects.map(project => ({ scopeId: project.id, scopeType: 'project' })),
      { scopeId: organizationId, scopeType: 'organization' },
      { scopeId: agent.id, scopeType: 'agent' },
    ],
  }
}

const userScopes = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  userId: string,
  entitlements: LiveEntitlements,
  teamId: string | null,
  requiredScopes: readonly BasisScopeRow[],
  visibleAgents?: DisclosureViewerAuthority['visibleAgents'],
  userReadFacts?: KnowledgeUserReadFacts,
): Promise<DisclosureViewer> => {
  if (entitlements.kind === 'denied') return { kind: 'denied' }
  const uoa = entitlements.kind === 'uoa'
  const prepared = visibleAgents?.scope
  const exactAgents = prepared?.organizationId === organizationId && prepared.userId === userId
    && prepared.teamId === teamId && Boolean(prepared.uoaMembershipVerified) === uoa
    ? visibleAgents?.ids : undefined
  // Every arm below stays inside the selected team: a person in two teams
  // holds the channels (direct messages and homes included), projects and
  // agents of the one they stand in. Without one, nothing.
  const facts = knowledgeFactsMatchReader(userReadFacts, organizationId, userId, teamId, uoa) ? userReadFacts : null
  const [channels, teams, projects, visibleAgentIds] = facts
    ? [facts.channelIds.map(channelId => ({ channelId })), facts.teamIds.map(teamId => ({ teamId })),
      facts.disclosureProjectIds.map(projectId => ({ projectId })), facts.visibleAgentIds]
    : !teamId
    ? [[], [], [], []]
    : await Promise.all([
      prisma.channelMember.findMany({
        where: {
          userId,
          channel: { organizationId, ...channelInTeamWhere(teamId), deletedAt: null },
        },
        select: { channelId: true },
      }),
      uoa
        ? Promise.resolve(entitlements.teamIds.filter((id) => id === teamId).map((id) => ({ teamId: id })))
        : prisma.teamMember.findMany({
          where: { userId, teamId, team: { project: { organizationId } } },
          select: { teamId: true },
        }),
      prisma.projectMember.findMany({
        where: {
          userId,
          project: { organizationId, deletedAt: null, ...projectInTeamWhere(teamId) },
        },
        select: { projectId: true },
      }),
      exactAgents ? Promise.resolve(exactAgents) : listVisibleAgentIdsForUser(prisma, {
        organizationId,
        teamId,
        userId,
        ...(uoa ? { uoaMembershipVerified: true } : {}),
      }),
    ])
  const knownChannelIds = new Set(channels.map((row) => row.channelId))
  // A reply may cite a public project or one an org administrator can read
  // without joining it. Match the direct project reader for just these cited
  // projects; neither another team's project nor discovery-only access grants
  // its content. Explicit memberships above remain useful for uncited scopes.
  const projectIds = new Set(projects.map(row => row.projectId))
  const requiredProjectIds = [...new Set(requiredScopes
    .filter(scope => scope.scopeType === 'project' && !projectIds.has(scope.scopeId))
    .map(scope => scope.scopeId))]
  if (teamId && requiredProjectIds.length > 0) {
    const localMember = uoa ? null : facts ? { role: facts.localRole } : await prisma.organizationMember.findFirst({
      where: { organizationId, userId, deactivatedAt: null }, select: { role: true },
    })
    const role = uoa ? entitlements.organizationRole : localMember?.role
    const candidates = facts?.requiredProjects
      ? facts.requiredProjects.filter(project => requiredProjectIds.includes(project.id))
      : await prisma.project.findMany({
      where: { id: { in: requiredProjectIds }, organizationId, deletedAt: null,
        AND: [projectInTeamWhere(teamId)] },
      select: { id: true, visibility: true,
        members: { where: { userId }, select: { id: true }, take: 1 } },
    })
    for (const project of candidates) {
      if (projectContentReadLevel({ visibility: project.visibility,
        isMember: project.members.length > 0, isOrganizationAdmin: role === 'owner' || role === 'admin' }) === 'full') {
        projectIds.add(project.id)
      }
    }
  }
  const mailScopes = teamId && teams.length > 0 && requiredScopes.length > 0
    ? facts?.mailAudiences && requiredScopes.every(scope => facts.materialScopes?.some(material =>
      material.scopeType === scope.scopeType && material.scopeId === scope.scopeId))
      ? projectMailboxDisclosureScopes(facts.mailAudiences)
    : await resolveMailboxDisclosureScopes(prisma, {
    organizationId, userId, teamId, entitlements,
    requiredScopes: requiredScopes.filter((scope) => scope.scopeType !== 'channel'
      || !knownChannelIds.has(scope.scopeId)),
  }) : []
  return {
    kind: 'user',
    teamId,
    scopes: [
      { scopeId: userId, scopeType: 'user' },
      ...mailScopes,
      ...channels.map((row) => ({ scopeId: row.channelId, scopeType: 'channel' })),
      ...teams.map((row) => ({ scopeId: row.teamId, scopeType: 'team' })),
      ...[...projectIds].map((scopeId) => ({ scopeId, scopeType: 'project' })),
      ...visibleAgentIds.map((scopeId) => ({ scopeId, scopeType: 'agent' })),
      { scopeId: organizationId, scopeType: 'organization' },
    ],
    userId,
  }
}

/** Resolves fresh human reach or explicit autonomous-agent product reach. */
export const resolveDisclosureViewer = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  userId: string | null | undefined,
  authority: DisclosureViewerAuthority,
): Promise<DisclosureViewer> => {
  if (!userId) {
    return authority.agentId
      ? agentScopes(prisma, organizationId, authority.agentId, authority.teamId)
      : { kind: 'autonomous' }
  }
  const carried = authority.sourceActor ? await consumeActorHumanAuthority(
    prisma as PrismaClient, authority.sourceActor) : null
  const carriedEntitlements = carried?.status === 'allowed' ? carried.entitlements : undefined
  const exactCarried = carriedEntitlements && liveEntitlementsMatchReader(carriedEntitlements,
    organizationId, userId, authority.teamId) ? carriedEntitlements : undefined
  if (authority.sourceActor?.actionContext.uoaIdentity && !exactCarried) return { kind: 'denied' }
  const entitlements = exactCarried ?? (authority.liveEntitlements
    ? liveEntitlementsMatchReader(authority.liveEntitlements, organizationId, userId, authority.teamId)
      ? authority.liveEntitlements
      : { kind: 'denied' } as const
    : await resolveLiveEntitlements(prisma, {
      allowStoredIdentity: authority.allowStoredUoaIdentity,
      organizationId,
      uoaIdentity: authority.uoaIdentity,
      userId,
    }))
  const viewer = await userScopes(prisma, organizationId, userId, entitlements,
    authority.teamId, authority.requiredScopes ?? [], authority.visibleAgents, authority.userReadFacts)
  if (viewer.kind === 'user' && authority.sourceActor && exactCarried) {
    Object.defineProperty(viewer, readerActor, { value: authority.sourceActor })
  }
  return viewer
}

/**
 * The team and project scopes a room's sole reader holds right now, resolved
 * the way the read predicate resolves them (UOA's live `/org/me` where UOA is
 * configured). In that person's own room these are implied by the destination
 * (`DisclosureDestinationChain.soleReaderScopes`). A reader UOA cannot vouch
 * for right now gets none, which keeps the stricter stamp.
 */
export const resolveSoleReaderScopes = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  soleReaderUserId: string | null | undefined,
  /** The team the run works in; the reader's scopes are taken inside it. */
  teamId: string | null,
  liveEntitlements?: LiveEntitlements,
): Promise<BasisScopeRow[]> => {
  if (!soleReaderUserId) return []
  const viewer = await resolveDisclosureViewer(prisma, organizationId, soleReaderUserId, {
    ...(liveEntitlements ? { liveEntitlements } : {}), teamId,
  })
  return viewer.kind === 'user'
    ? viewer.scopes.filter((scope) => scope.scopeType === 'team' || scope.scopeType === 'project')
    : []
}
