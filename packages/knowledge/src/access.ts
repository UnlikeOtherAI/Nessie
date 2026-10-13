import { Prisma, type PrismaClient } from '@prisma/client'
import {
  agentInTeamWhere,
  knowledgeSpaceInTeamWhere,
  listVisibleAgentIdsForUser,
  NO_SELECTED_TEAM_ID,
  teamContentProjectWhere,
  visibleKnowledgeSpaceWhere,
} from '@nessie/db'
import type { DisclosureViewer, LiveEntitlements } from '@nessie/runtime'
import type { KnowledgeSpaceRecord } from './types.js'

// Per-space access. The space creator always has full access. `bypass` is now
// reserved for genuine service/system actors (workers acting outside any
// principal, scheduled jobs, migrations) — user and agent viewers are always
// evaluated against the real access rules below.
export type SpaceViewerAgentScopes = {
  id: string
  parentAgentId: string | null
  // True when the agent has at least one channel binding in this org — grants
  // organization-visibility spaces, mirroring "every human in the org can read
  // an org-visibility space."
  orgBound: boolean
  channelIds: Set<string>
  teamIds: Set<string>
  projectIds: Set<string>
  // Spaces the agent was explicitly granted via KnowledgeSpaceMember.
  memberSpaceIds: Set<string>
}

/**
 * The selected team and what is in it (docs/standards/team-model.md → "The team
 * is the data boundary"): the projects whose documents are the team's and the
 * agents whose documents homes are. Loaded once with the viewer so the
 * synchronous checks below and the SQL search filter decide alike.
 */
export type SpaceViewerTeam = {
  teamId: string
  projectIds: ReadonlySet<string>
  agentIds: ReadonlySet<string>
}

export type SpaceViewer = {
  /**
   * Checked before every other arm, for an organisation owner or admin too.
   * Null for a viewer with no selected team, who reads nothing; a bypass
   * viewer is not team-scoped.
   */
  team: SpaceViewerTeam | null
  // A live UOA organization assertion is the human base entitlement where SSO
  // owns the tenant. Explicit Nessie grants only apply after this passes.
  // Every non-service viewer carries a fresh, exact organization proof.
  // An explicit false is the only representation for denied/mismatched proof.
  baseEntitled: boolean
  bypass: boolean
  // The request-level disclosure resolver is attached by API/worker adapters.
  // Keeping it with the space proof prevents a second UOA freshness read.
  disclosureViewer?: DisclosureViewer | null
  organizationRole: string | null
  uoaMembershipVerified: boolean
  userId: string | null
  projectIds: Set<string>
  visibleAgentIds: Set<string>
  agent?: SpaceViewerAgentScopes
}

export type SpaceViewerPrincipal =
  | { actorType: 'user'; actorId: string }
  | { actorType: 'agent'; actorId: string }
  | { actorType: 'service'; actorId: string | null }

type SpaceAccessFacts = Pick<
  KnowledgeSpaceRecord,
  | 'visibility'
  | 'writeRestricted'
  | 'projectId'
  | 'teamId'
  | 'channelId'
  | 'createdBy'
  | 'memberUserIds'
  | 'memberAgentIds'
  | 'sensitivityTier'
  | 'privateToAgentId'
  | 'ownerAgentId'
>

/**
 * Whether a space is in the viewer's selected team. A refusal here reads as a
 * missing space: callers answer a sibling team's id exactly as an unknown one.
 */
export const isSpaceInViewerTeam = (
  space: Pick<SpaceAccessFacts, 'ownerAgentId' | 'projectId'>,
  viewer: Pick<SpaceViewer, 'bypass' | 'team'>,
): boolean => {
  if (viewer.bypass) return true
  if (!viewer.team) return false
  return space.ownerAgentId !== null
    ? viewer.team.agentIds.has(space.ownerAgentId)
    : viewer.team.projectIds.has(space.projectId)
}

const isMember = (space: SpaceAccessFacts, viewer: SpaceViewer): boolean =>
  viewer.userId !== null && space.memberUserIds.includes(viewer.userId)

const isCreator = (space: SpaceAccessFacts, viewer: SpaceViewer): boolean =>
  viewer.userId !== null && space.createdBy === viewer.userId

// Rules 2-4 of the agent access model: private-to-this-agent, creator, an
// explicit KnowledgeSpaceMember grant, or proprietorship of the agent's own
// documents home (including a spawn_subtask child's parent). Shared by read
// and write so the plan's §4.1/§4.2 permissions cannot diverge.
const agentHasExplicitGrant = (
  space: SpaceAccessFacts,
  agent: SpaceViewerAgentScopes,
): boolean =>
  space.privateToAgentId === agent.id ||
  space.createdBy === agent.id ||
  space.memberAgentIds.includes(agent.id) ||
  // A child works in its parent's home rather than receiving a second space;
  // see docs/plans/2026-08-31-agent-documents.md §4.1.
  space.ownerAgentId === agent.id ||
  (agent.parentAgentId !== null && space.ownerAgentId === agent.parentAgentId)

// Rule 5: fall back to visibility-scoped reach when there is no explicit
// grant. `private` visibility is members-only, so it has no agent arm here.
const agentReachesByVisibility = (
  space: SpaceAccessFacts,
  agent: SpaceViewerAgentScopes,
): boolean => {
  switch (space.visibility) {
    case 'organization':
      return agent.orgBound
    case 'project':
      return agent.projectIds.has(space.projectId)
    case 'team':
      return typeof space.teamId === 'string' && agent.teamIds.has(space.teamId)
    case 'channel':
      return typeof space.channelId === 'string' && agent.channelIds.has(space.channelId)
    default:
      return false
  }
}

const canAgentReadSpace = (
  space: SpaceAccessFacts,
  agent: SpaceViewerAgentScopes,
): boolean => {
  // Restricted content is humans-only: this wins over every other agent arm,
  // including the agent's own private space or explicit membership.
  if (space.sensitivityTier === 'restricted') return false
  return agentHasExplicitGrant(space, agent) || agentReachesByVisibility(space, agent)
}

const canAgentWriteSpace = (
  space: SpaceAccessFacts,
  agent: SpaceViewerAgentScopes,
): boolean => {
  if (space.sensitivityTier === 'restricted') return false
  if (space.writeRestricted) return agentHasExplicitGrant(space, agent)
  return agentHasExplicitGrant(space, agent) || agentReachesByVisibility(space, agent)
}

export const canReadSpace = (space: SpaceAccessFacts, viewer: SpaceViewer): boolean => {
  if (viewer.bypass) return true
  if (!isSpaceInViewerTeam(space, viewer)) return false
  if (viewer.baseEntitled === false) return false
  if (viewer.agent) return canAgentReadSpace(space, viewer.agent)
  if (space.ownerAgentId !== null) {
    // Agent homes derive their audience from live agent visibility; stored
    // `private` is only the fail-closed floor. Explicit human membership stays
    // a deliberate grant. Never fall through (agent-documents.md §4.1).
    return viewer.visibleAgentIds.has(space.ownerAgentId) || isMember(space, viewer)
  }
  if (isCreator(space, viewer)) return true
  switch (space.visibility) {
    case 'organization':
      return true
    case 'project':
      return viewer.projectIds.has(space.projectId)
    default:
      // private / channel / team → explicit members only
      return isMember(space, viewer)
  }
}

export const canWriteSpace = (space: SpaceAccessFacts, viewer: SpaceViewer): boolean => {
  if (viewer.bypass) return true
  if (!isSpaceInViewerTeam(space, viewer)) return false
  if (viewer.baseEntitled === false) return false
  if (viewer.agent) return canAgentWriteSpace(space, viewer.agent)
  if (space.ownerAgentId !== null) {
    // `writeRestricted` is the steward's explicit narrowing switch and wins
    // over read-derived access. Otherwise colleagues who can see the agent may
    // edit its notebook; see agent-documents.md §4.2.
    if (space.writeRestricted) return isMember(space, viewer)
    return viewer.visibleAgentIds.has(space.ownerAgentId) || isMember(space, viewer)
  }
  if (isCreator(space, viewer)) return true
  // "public read-only, private write": readable per visibility, written by members.
  if (space.writeRestricted) return isMember(space, viewer)
  switch (space.visibility) {
    case 'organization':
      return true
    case 'project':
      return viewer.projectIds.has(space.projectId)
    default:
      return isMember(space, viewer)
  }
}

// Query-time counterpart of canReadSpace. Lists must apply the same decision
// before pagination: filtering a single arbitrary page in memory can hide a
// readable private space behind a page of newer inaccessible ones.
//
// The user arm delegates to @nessie/db's shared agent-visibility-aware
// predicate. The agent arm mirrors canAgentReadSpace structurally; agents do
// not have a reusable database predicate because their reach is assembled
// from bindings when the viewer is loaded.
export const readableKnowledgeSpaceWhere = (
  organizationId: string,
  viewer: SpaceViewer,
): Prisma.KnowledgeSpaceWhereInput | null => {
  if (viewer.bypass) return null
  if (viewer.baseEntitled === false) return { id: { in: [] } }
  if (!viewer.agent) {
    if (viewer.userId === null) return { id: { in: [] } }
    return visibleKnowledgeSpaceWhere({
      organizationId,
      teamId: viewer.team?.teamId ?? null,
      userId: viewer.userId,
      ...(viewer.uoaMembershipVerified ? { uoaMembershipVerified: true } : {}),
    })
  }

  const { agent } = viewer
  const ownerAgentIds = [agent.id, ...(agent.parentAgentId ? [agent.parentAgentId] : [])]
  const reach: Prisma.KnowledgeSpaceWhereInput[] = [
    { privateToAgentId: agent.id },
    { createdBy: agent.id },
    { ownerAgentId: { in: ownerAgentIds } },
    { members: { some: { agentId: agent.id } } },
  ]
  if (agent.orgBound) reach.push({ visibility: 'organization' })
  if (agent.projectIds.size > 0) {
    reach.push({ visibility: 'project', projectId: { in: Array.from(agent.projectIds) } })
  }
  if (agent.teamIds.size > 0) {
    reach.push({ visibility: 'team', teamId: { in: Array.from(agent.teamIds) } })
  }
  if (agent.channelIds.size > 0) {
    reach.push({ visibility: 'channel', channelId: { in: Array.from(agent.channelIds) } })
  }
  return {
    organizationId,
    deletedAt: null,
    sensitivityTier: { not: 'restricted' },
    // The team before every grant: an agent reaches nothing of another team.
    AND: [knowledgeSpaceInTeamWhere(viewer.team?.teamId ?? NO_SELECTED_TEAM_ID)],
    OR: reach,
  }
}

/** The selected team's projects and agents, for the viewer's own checks. */
const loadViewerTeam = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string | null,
): Promise<SpaceViewerTeam | null> => {
  if (!teamId) return null
  const [projects, agents] = await Promise.all([
    prisma.project.findMany({
      where: { organizationId, ...teamContentProjectWhere(teamId) },
      select: { id: true },
    }),
    prisma.agent.findMany({
      where: { organizationId, ...agentInTeamWhere(teamId) },
      select: { id: true },
    }),
  ])
  return {
    teamId,
    projectIds: new Set(projects.map((project) => project.id)),
    agentIds: new Set(agents.map((agent) => agent.id)),
  }
}

const deniedUserViewer = (userId: string): SpaceViewer => ({
  team: null,
  baseEntitled: false,
  bypass: false,
  organizationRole: null,
  uoaMembershipVerified: false,
  userId,
  projectIds: new Set(),
  visibleAgentIds: new Set(),
})

const entitlementMatches = (
  entitlement: LiveEntitlements | undefined,
  organizationId: string,
  userId: string,
): entitlement is Exclude<LiveEntitlements, { kind: 'denied' }> =>
  entitlement !== undefined
  && entitlement.kind !== 'denied'
  && entitlement.organizationId === organizationId
  && entitlement.userId === userId

const loadUserViewer = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  teamId: string | null,
  liveEntitlements?: LiveEntitlements,
): Promise<SpaceViewer> => {
  // A user viewer is never inferred from persisted membership. In an UOA
  // tenant the passed proof is `/org/me`; in an unbound tenant it is the
  // current active local membership resolved by the shared runtime seam.
  if (!entitlementMatches(liveEntitlements, organizationId, userId)) {
    return deniedUserViewer(userId)
  }
  const uoa = liveEntitlements.kind === 'uoa'
  const [team, memberships, visibleAgentIds, localMembership] = await Promise.all([
    loadViewerTeam(prisma, organizationId, teamId),
    prisma.projectMember.findMany({
      select: { projectId: true },
      where: { userId, project: { organizationId } },
    }),
    listVisibleAgentIdsForUser(prisma, {
      organizationId,
      teamId,
      userId,
      ...(uoa ? { uoaMembershipVerified: true } : {}),
    }),
    uoa
      ? Promise.resolve(null)
      : prisma.organizationMember.findFirst({
          where: { deactivatedAt: null, organizationId, userId },
          select: { role: true },
        }),
  ])
  // The local role comes from the same active-membership authority that
  // produced the local proof; a concurrent deactivation narrows immediately.
  if (!uoa && !localMembership) return deniedUserViewer(userId)
  return {
    team,
    baseEntitled: true,
    bypass: false,
    organizationRole: uoa ? liveEntitlements.organizationRole : localMembership?.role ?? null,
    uoaMembershipVerified: uoa,
    userId,
    projectIds: new Set(memberships.map((m) => m.projectId)),
    visibleAgentIds: new Set(visibleAgentIds),
  }
}

const loadAgentViewer = async (
  prisma: PrismaClient,
  organizationId: string,
  agentId: string,
  teamId: string | null,
  baseEntitled: boolean,
): Promise<SpaceViewer> => {
  // One tenant-scoped agent read carries the parent, binding reach, and
  // explicit grants together. Besides avoiding another round trip, this makes
  // a missing/cross-tenant principal fail closed before any access predicate.
  // Its reach is the bindings it has in the team it is working in.
  const [agent, team] = await Promise.all([prisma.agent.findFirst({
    where: { id: agentId, organizationId },
    select: {
      parentAgentId: true,
      bindings: {
        where: {
          channel: {
            organizationId,
            ...(teamId ? { project: { is: teamContentProjectWhere(teamId) } } : { id: { in: [] } }),
          },
        },
        select: {
          channelId: true,
          channel: { select: { teamId: true, projectId: true } },
        },
      },
      knowledgeSpaceMemberships: {
        where: { organizationId },
        select: { spaceId: true },
      },
    },
  }), loadViewerTeam(prisma, organizationId, teamId)])
  if (!agent) throw new Error('Agent viewer not found in organization')

  const channelIds = new Set<string>()
  const teamIds = new Set<string>()
  const projectIds = new Set<string>()
  for (const binding of agent.bindings) {
    channelIds.add(binding.channelId)
    teamIds.add(binding.channel.teamId)
    if (binding.channel.projectId) projectIds.add(binding.channel.projectId)
  }
  return {
    team,
    baseEntitled,
    bypass: false,
    organizationRole: null,
    uoaMembershipVerified: false,
    userId: null,
    projectIds: new Set(),
    visibleAgentIds: new Set(),
    agent: {
      id: agentId,
      parentAgentId: agent.parentAgentId,
      orgBound: agent.bindings.length > 0,
      channelIds,
      teamIds,
      projectIds,
      memberSpaceIds: new Set(agent.knowledgeSpaceMemberships.map((m) => m.spaceId)),
    },
  }
}

// Resolves the access facts for one principal, once per request. Service
// actors (workers acting outside any user/agent, migrations, system jobs)
// bypass per-space checks entirely; users and agents are always evaluated
// against `canReadSpace` / `canWriteSpace`.
export const loadSpaceViewer = async (
  prisma: PrismaClient,
  organizationId: string,
  principal: SpaceViewerPrincipal,
  options: {
    // Must be the shared runtime proof resolved for this request/tool.
    liveEntitlements?: LiveEntitlements
    // An agent delegated to a human carries that human's exact proof too.
    effectiveUserId?: string | null
    /**
     * The selected team: `tenant.teamId` on a request, the owning team of the
     * run's channel for an agent. Required, so no caller forgets it; a
     * service principal ignores it.
     */
    teamId: string | null
  },
): Promise<SpaceViewer> => {
  if (principal.actorType === 'service') {
    return {
      team: null,
      baseEntitled: true,
      bypass: true,
      organizationRole: null,
      uoaMembershipVerified: false,
      userId: null,
      projectIds: new Set(),
      visibleAgentIds: new Set(),
    }
  }
  if (principal.actorType === 'user') {
    return loadUserViewer(prisma, organizationId, principal.actorId, options.teamId, options.liveEntitlements)
  }
  const delegatedUserId = options.effectiveUserId
  const baseEntitled = delegatedUserId
    ? entitlementMatches(options.liveEntitlements, organizationId, delegatedUserId)
    : true
  return loadAgentViewer(prisma, organizationId, principal.actorId, options.teamId, baseEntitled)

}

// ───────────────────────── page-level shares ──────────────────────────────
//
// A person-to-person share is a grant on one page in the sharer's own personal
// space; for a folder it covers every descendant, resolved by walking up from
// the page at read time rather than by copying a row onto each child. The walk
// is depth-capped at 64, like the Get Info walk: a deeper tree is a data error,
// not a case to support.
//
// The nearest share wins. A `view` share on a folder and an `edit` share on one
// document inside it therefore grant edit on that document and view on its
// siblings — the closer grant is the more deliberate one, and letting an outer
// `edit` override an inner `view` would silently widen a narrowing the owner
// made on purpose.
const PAGE_SHARE_WALK_DEPTH = 64

const SHARE_ACCESS_RANK: Record<KnowledgePageShareAccessLevel, number> = { view: 0, edit: 1 }

export type KnowledgePageShareAccessLevel = 'view' | 'edit'

/**
 * True when `userId` holds a share at or above `minimum` on `pageId` or on the
 * nearest ancestor of it that carries one.
 *
 * This is never a grant on the space: it answers for one page id, which is what
 * keeps an `edit` share from becoming write access to the owner's documents.
 */
export const pageSharedWithUser = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    pageId: string
    userId: string
    minimum: KnowledgePageShareAccessLevel
  },
): Promise<boolean> => {
  const rows = await prisma.$queryRaw<{ access: KnowledgePageShareAccessLevel }[]>(Prisma.sql`
    WITH RECURSIVE chain AS (
      SELECT id, parent_page_id, 0 AS depth
        FROM knowledge_pages
       WHERE id = ${input.pageId}::uuid
         AND organization_id = ${input.organizationId}::uuid
         AND deleted_at IS NULL
      UNION ALL
      SELECT p.id, p.parent_page_id, chain.depth + 1
        FROM knowledge_pages p
        JOIN chain ON p.id = chain.parent_page_id
       WHERE chain.depth < ${PAGE_SHARE_WALK_DEPTH}
         AND p.organization_id = ${input.organizationId}::uuid
         AND p.deleted_at IS NULL
    )
    SELECT s.access::text AS access
      FROM knowledge_page_shares s
      JOIN chain ON s.page_id = chain.id
     WHERE s.grantee_user_id = ${input.userId}::uuid
       AND s.organization_id = ${input.organizationId}::uuid
     ORDER BY chain.depth ASC
     LIMIT 1
  `)
  const nearest = rows[0]
  if (!nearest) return false
  return SHARE_ACCESS_RANK[nearest.access] >= SHARE_ACCESS_RANK[input.minimum]
}

/**
 * The SQL arm for listings: every page id the user reaches through a share,
 * shared roots plus their descendants. Usable as `id IN (${sharedPageIdsSql(…)})`.
 *
 * Deliberately structural — it says nothing about status or version basis, so a
 * caller still applies its own archived filter and the disclosure check.
 */
export const sharedPageIdsSql = (organizationId: string, userId: string): Prisma.Sql => Prisma.sql`
  WITH RECURSIVE shared_root AS (
    SELECT p.id, 0 AS depth
      FROM knowledge_page_shares s
      JOIN knowledge_pages p ON p.id = s.page_id
     WHERE s.grantee_user_id = ${userId}::uuid
       AND s.organization_id = ${organizationId}::uuid
       AND p.deleted_at IS NULL
    UNION ALL
    SELECT c.id, shared_root.depth + 1
      FROM knowledge_pages c
      JOIN shared_root ON c.parent_page_id = shared_root.id
     WHERE shared_root.depth < ${PAGE_SHARE_WALK_DEPTH}
       AND c.organization_id = ${organizationId}::uuid
       AND c.deleted_at IS NULL
  )
  SELECT id FROM shared_root
`
