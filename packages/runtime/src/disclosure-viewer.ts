import type { PrismaClient } from '@prisma/client'
import {
  agentBoundProjectWhere, channelInTeamWhere, isTeamGuest, listCustomConnectorScopes, listVisibleAgentIdsForUser,
  memberCanUseTeamSection, projectInTeamWhere, teamContentProjectWhere, teamScopeViewer,
} from '@nessie/db'
import { isAdminRole, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { consumeBoundActorHumanAuthority } from './actor-human-authority.js'
import { projectContentReadLevel } from './project-read-policy.js'
import { DEV_SECTION_SCOPE, type BasisScopeRow, type DisclosureViewer } from './disclosure-predicate.js'
import { resolveMailboxDisclosureScopes } from './mailbox-disclosure-scopes.js'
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
  | 'guestSetup'
  | 'knowledgePageShare'
  | 'knowledgeSpace'
  | 'mcpServerInstance'
  | 'organization'
  | 'organizationMember'
  | 'user'
  | 'productAccountLink'
  | 'project'
  | 'projectMember'
  | 'scopeDisclosureGrant'
  | 'team'
  | 'teamMember'
  | 'teamSectionRule'>

export type DisclosureViewerAuthority = {
  /** Queue consumers can defer an inconclusive proof check instead of treating it as revocation. */
  onProofUnavailable?: () => never
  sourceActor?: AuthorizedActionContext
  /** Only the session-authenticated human thread read resolves direct document shares. */
  signedThreadRead?: boolean
  /** Resolve only the cited audiences, including mail, direct shares and Dev access. */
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
  /** Live-checked in the current request (`false` elides nested `guest_setups` subqueries). */
  viewerIsGuest?: boolean
  /** Same-request preloaded local role; avoids redundant `organizationMember.findFirst`. */
  localOrganizationRole?: string | null
  /** Same-request preloaded visible agent ids; avoids duplicate `Agent.findMany` in knowledge reads. */
  preloadedVisibleAgentIds?: readonly string[] | Promise<readonly string[]>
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
        ? { where: { channel: { ...channelInTeamWhere(teamId, null), deletedAt: null } }, select: { channelId: true } }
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
  requiredScopes?: readonly BasisScopeRow[],
  signedThreadRead = false,
  hints: {
    viewerIsGuest?: boolean
    localOrganizationRole?: string | null
    preloadedVisibleAgentIds?: readonly string[] | Promise<readonly string[]>
  } = {},
): Promise<DisclosureViewer> => {
  if (entitlements.kind === 'denied') return { kind: 'denied' }
  // When the caller explicitly states the material being read carries zero
  // basis scopes, no scope predicate can withhold or share anything, so we
  // skip all membership/space/agent/mailbox scope queries while preserving
  // the entitlement check above.
  if (requiredScopes !== undefined && requiredScopes.length === 0) {
    return {
      kind: 'user',
      teamId,
      scopes: [
        { scopeId: userId, scopeType: 'user' },
        { scopeId: organizationId, scopeType: 'organization' },
      ],
      userId,
    }
  }
  const uoa = entitlements.kind === 'uoa'
  const citedSpaceIds = requiredScopes?.filter(scope => scope.scopeType === 'space').map(scope => scope.scopeId)
  const citedScopes = requiredScopes ?? []
  const needsProjects = requiredScopes === undefined
    || citedScopes.some(scope => scope.scopeType === 'project' || scope.scopeType === 'custom')
  const needsAgents = requiredScopes === undefined
    || citedScopes.some(scope => scope.scopeType === 'agent')
  const scopeViewer = teamScopeViewer(userId, hints.viewerIsGuest)
  // Every arm below stays inside the selected team: a person in two teams
  // holds the channels (direct messages and homes included), projects and
  // agents of the one they stand in. Without one, nothing.
  const [channels, teams, projects, privateSpaces, guest] = !teamId
    ? [[], [], [], [], false]
    : await Promise.all([
      prisma.channelMember.findMany({
        where: {
          userId,
          channel: { organizationId, ...channelInTeamWhere(teamId, scopeViewer), deletedAt: null },
        },
        select: { channelId: true },
      }),
      uoa
        ? Promise.resolve(entitlements.teamIds.filter((id) => id === teamId).map((id) => ({ teamId: id })))
        : prisma.teamMember.findMany({
          where: { userId, teamId, team: { project: { organizationId } } },
          select: { teamId: true },
        }),
      !needsProjects
        ? Promise.resolve([])
        : prisma.projectMember.findMany({
          where: {
            userId,
            project: { organizationId, deletedAt: null, ...projectInTeamWhere(teamId, scopeViewer) },
          },
          select: { projectId: true },
        }),
      citedSpaceIds?.length === 0 ? [] : prisma.knowledgeSpace.findMany({
        where: {
          deletedAt: null,
          organizationId,
          visibility: 'private',
          userId: null,
          ownerAgentId: null,
          ...(citedSpaceIds ? { id: { in: citedSpaceIds } } : {}),
          project: { is: teamContentProjectWhere(teamId, scopeViewer) },
          OR: [
            { createdBy: userId },
            { members: { some: { userId } } },
          ],
        },
        select: { id: true },
      }),
      hints.viewerIsGuest !== undefined
        ? Promise.resolve(hints.viewerIsGuest)
        : isTeamGuest(prisma, { teamId, userId }),
    ])
  const knownChannelIds = new Set(channels.map((row) => row.channelId))
  // A reply may cite a public project or one an org administrator can read
  // without joining it. Match the direct project reader for just these cited
  // projects; neither another team's project nor discovery-only access grants
  // its content. Explicit memberships above remain useful for uncited scopes.
  const projectIds = new Set(projects.map(row => row.projectId))
  const requiredProjectIds = [...new Set(citedScopes
    .filter(scope => scope.scopeType === 'project' && !projectIds.has(scope.scopeId))
    .map(scope => scope.scopeId))]
  const needsLocalRole = !uoa && teamId && (
    (needsAgents && teams.length > 0 && !guest && !hints.preloadedVisibleAgentIds)
    || requiredProjectIds.length > 0
  )
  const localMember = needsLocalRole && hints.localOrganizationRole === undefined
    ? await prisma.organizationMember.findFirst({
      where: { organizationId, userId, deactivatedAt: null }, select: { role: true },
    }) : null
  const role = uoa ? entitlements.organizationRole : (hints.localOrganizationRole ?? localMember?.role)
  // Job discovery can cite every agent in the requester's picker. Apply the
  // same visibility rule to existing replies, job records and agent reads.
  const visibleAgentIds = teamId && needsAgents && teams.length
    ? (hints.preloadedVisibleAgentIds !== undefined
      ? [...await hints.preloadedVisibleAgentIds]
      : await listVisibleAgentIdsForUser(prisma, { organizationId, teamId, userId,
        ...(uoa ? { uoaMembershipVerified: true } : {}),
        ...(hints.viewerIsGuest !== undefined ? { viewerIsGuest: hints.viewerIsGuest } : {}) },
        !guest && isAdminRole(role)))
    : []
  if (teamId && requiredProjectIds.length > 0) {
    const candidates = await prisma.project.findMany({
      where: { id: { in: requiredProjectIds }, organizationId, deletedAt: null,
        AND: [projectInTeamWhere(teamId, guest ? userId : null)] },
      select: { id: true, visibility: true,
        members: { where: { userId }, select: { id: true }, take: 1 } },
    })
    for (const project of candidates) {
      if (projectContentReadLevel({ visibility: project.visibility,
        isMember: project.members.length > 0, isOrganizationAdmin: isAdminRole(role) }) === 'full') {
        projectIds.add(project.id)
      }
    }
  }
  const shareIds = signedThreadRead ? citedScopes.filter(scope => scope.scopeType === 'knowledge_page_share')
    .map(scope => scope.scopeId) : []
  const shares = teamId && teams.length && shareIds.length ? await prisma.knowledgePageShare.findMany({
    where: { id: { in: shareIds }, organizationId, granteeUserId: userId,
      page: { organizationId, kind: 'document', status: { not: 'archived' }, deletedAt: null,
        space: { organizationId, visibility: 'private', deletedAt: null, ownerAgentId: null,
          project: { organizationId, deletedAt: null, ...teamContentProjectWhere(teamId, null) } } } },
    select: { id: true, spaceId: true, grantedByUserId: true,
      page: { select: { projectId: true, space: { select: { id: true, userId: true, projectId: true } } } } },
  }) : []
  const directShares = shares.filter(({ page, spaceId, grantedByUserId }) =>
    page.space.id === spaceId && page.space.userId === grantedByUserId && page.space.projectId === page.projectId)
  const custom = teamId && teams.length && citedScopes.some(scope => scope.scopeType === 'custom')
    ? await listCustomConnectorScopes(prisma, { organizationId, teamId, userId,
      memberProjectIds: projects.map(p => p.projectId), guest })
    : null
  const mailScopes = teamId && teams.length > 0 && !guest ? await resolveMailboxDisclosureScopes(prisma, {
    organizationId, userId, teamId, entitlements,
    requiredScopes: citedScopes.filter((scope) => scope.scopeType !== 'channel'
      || !knownChannelIds.has(scope.scopeId)),
  }) : []
  return {
    kind: 'user',
    teamId,
    scopes: [
      { scopeId: userId, scopeType: 'user' },
      ...mailScopes,
      ...directShares.map(({ id }) => ({ scopeType: 'knowledge_page_share', scopeId: id })),
      ...(custom?.customScopeIds ?? []).map(scopeId => ({ scopeType: 'custom', scopeId })),
      ...channels.map((row) => ({ scopeId: row.channelId, scopeType: 'channel' })),
      // What the whole team or organisation may read is not for the team's guests.
      ...(guest ? [] : teams.map((row) => ({ scopeId: row.teamId, scopeType: 'team' }))),
      ...[...projectIds].map((scopeId) => ({ scopeId, scopeType: 'project' })),
      ...visibleAgentIds.map((scopeId) => ({ scopeId, scopeType: 'agent' })),
      ...privateSpaces.map(({ id }) => ({ scopeType: 'space', scopeId: id })),
      ...(guest ? [] : [{ scopeId: organizationId, scopeType: 'organization' }]),
    ],
    userId,
  }
}

/**
 * A worker may have resolved its viewer before loading the transcript. Resolve
 * Dev once per batch that cites it. A shared presence holds only the room's
 * common scopes and cannot borrow either participant's personal permission.
 */
export const withDevSectionAccess = async (
  prisma: Pick<DisclosureAccessPrisma, 'teamSectionRule' | 'guestSetup'>,
  viewer: DisclosureViewer,
  requiredScopes: readonly BasisScopeRow[],
): Promise<DisclosureViewer> => {
  if (viewer.kind !== 'user' || !viewer.teamId) return viewer
  const { teamId, userId } = viewer
  if (!requiredScopes.some(scope => scope.scopeType === DEV_SECTION_SCOPE && scope.scopeId === teamId)
    || !viewer.scopes.some(scope => scope.scopeType === 'team' && scope.scopeId === teamId)
    || !viewer.scopes.some(scope => scope.scopeType === 'user' && scope.scopeId === userId)) return viewer
  const scopes = viewer.scopes.filter(scope => scope.scopeType !== DEV_SECTION_SCOPE)
  if (await memberCanUseTeamSection(prisma, teamId, userId, 'dev')) {
    scopes.push({ scopeType: DEV_SECTION_SCOPE, scopeId: teamId })
  }
  const resolved = { ...viewer, scopes }
  const actor = disclosureReaderActorOf(viewer)
  if (actor) Object.defineProperty(resolved, readerActor, { value: actor })
  return resolved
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
  const carried = authority.sourceActor ? await consumeBoundActorHumanAuthority(
    prisma as PrismaClient, authority.sourceActor) : null
  if (carried?.status === 'expired' || carried?.status === 'unavailable') {
    authority.onProofUnavailable?.()
  }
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
  const reader = authority.sourceActor
  const signedThreadRead = authority.signedThreadRead && reader?.actor.actorType === 'user'
    && reader.actor.actorId === userId && !reader.actionContext.agentCredentialId
    && reader.tenant.organizationId === organizationId && reader.tenant.teamId === authority.teamId
  const base = await userScopes(prisma, organizationId, userId, entitlements,
    authority.teamId, authority.requiredScopes, signedThreadRead, {
      viewerIsGuest: authority.viewerIsGuest,
      localOrganizationRole: authority.localOrganizationRole,
      preloadedVisibleAgentIds: authority.preloadedVisibleAgentIds,
    })
  const viewer = authority.requiredScopes?.length
    ? await withDevSectionAccess(prisma, base, authority.requiredScopes) : base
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
