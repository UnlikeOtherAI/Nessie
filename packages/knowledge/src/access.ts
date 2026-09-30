import { Prisma, type PrismaClient } from '@prisma/client'
import { listVisibleAgentIdsForUser, visibleKnowledgeSpaceWhere } from '@nessie/db'
import { freshTeamAuthority, isAgentVisibleToUser, type DisclosureViewer } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import type { KnowledgeSpaceRecord } from './types.js'

// Per-space access follows the original admitted principal. Service or
// administrative attribution never grants another person’s private content.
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

export type SpaceViewer = {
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
    OR: reach,
  }
}

const deniedUserViewer = (userId: string): SpaceViewer => ({
  baseEntitled: false,
  bypass: false,
  organizationRole: null,
  uoaMembershipVerified: false,
  userId,
  projectIds: new Set(),
  visibleAgentIds: new Set(),
})

const loadUserViewer = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
): Promise<SpaceViewer> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== organizationId || original.scope.principalKind !== 'user'
    || original.scope.principalId !== userId) return deniedUserViewer(userId)
  const [memberships, visibleAgentIds] = await Promise.all([
    prisma.projectMember.findMany({
      select: { projectId: true },
      where: { userId, project: { organizationId, teamId: original.scope.teamId, deletedAt: null } },
    }),
    listVisibleAgentIdsForUser(prisma, {
      organizationId, userId, uoaMembershipVerified: original.uoaIdentity !== null,
    }),
  ])
  const current = await freshTeamAuthority()
  return {
    baseEntitled: true,
    bypass: false,
    organizationRole: current.organizationRole,
    uoaMembershipVerified: current.uoaIdentity !== null,
    userId,
    projectIds: new Set(memberships.map((membership) => membership.projectId)),
    visibleAgentIds: new Set(visibleAgentIds),
  }
}

const loadAgentViewer = async (
  prisma: PrismaClient,
  organizationId: string,
  agentId: string,
  baseEntitled: boolean,
): Promise<SpaceViewer> => {
  // One tenant-scoped agent read carries the parent, binding reach, and
  // explicit grants together. Besides avoiding another round trip, this makes
  // a missing/cross-tenant principal fail closed before any access predicate.
  const original = await freshTeamAuthority()
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, organizationId, teamId: original.scope.teamId, deletedAt: null },
    select: {
      parentAgentId: true,
      bindings: {
        where: { channel: { organizationId, teamId: original.scope.teamId, deletedAt: null } },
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
  })
  await freshTeamAuthority()
  if (!agent) throw new TeamScopeError('The original agent is not available.')

  const channelIds = new Set<string>()
  const teamIds = new Set<string>()
  const projectIds = new Set<string>()
  for (const binding of agent.bindings) {
    channelIds.add(binding.channelId)
    teamIds.add(binding.channel.teamId)
    projectIds.add(binding.channel.projectId)
  }
  return {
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

/** Fresh original Team/person authority; cached entitlements and service roles confer no content grant. */
export const loadSpaceViewer = async (
  prisma: PrismaClient,
  organizationId: string,
  principal: SpaceViewerPrincipal,
  options: { effectiveUserId?: string | null } = {},
): Promise<SpaceViewer> => {
  const original = await freshTeamAuthority()
  const scope = original.scope
  if (scope.organizationId !== organizationId) throw new TeamScopeError()
  if (principal.actorType === 'service') {
    return { baseEntitled: false, bypass: false, organizationRole: null,
      uoaMembershipVerified: false, userId: null, projectIds: new Set(), visibleAgentIds: new Set() }
  }
  if (principal.actorType === 'user') {
    return loadUserViewer(prisma, organizationId, principal.actorId)
  }
  if (scope.principalKind === 'agent' && scope.principalId === principal.actorId && !options.effectiveUserId) {
    return loadAgentViewer(prisma, organizationId, principal.actorId, true)
  }
  if (scope.principalKind !== 'user' || options.effectiveUserId !== scope.principalId
    || !await isAgentVisibleToUser(prisma, scope.principalId, organizationId, principal.actorId)) {
    throw new TeamScopeError('Agent knowledge requires its verified original principal and live reach.')
  }
  await freshTeamAuthority()
  return loadAgentViewer(prisma, organizationId, principal.actorId, true)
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
