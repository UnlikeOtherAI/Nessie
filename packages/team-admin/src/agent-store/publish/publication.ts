import type { Prisma, PrismaClient } from '@prisma/client'
import { resolveAgentEditAuthority, resolveOriginalActorEntitlements, type LiveEntitlements, type AgentEditReadFacts } from '@nessie/runtime'
import {
  decodeKeysetCursor,
  encodeKeysetCursor,
  evaluateAgentStoreGate,
  isAdminActor,
  type PaginationMeta,
  type AgentStoreAudience,
  type AgentStoreMineResponse,
  type AgentStoreNotPublishableReason,
  type AgentStorePublication,
  type AgentStorePublishableAgentsResponse,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { buildAgentEntitlementWhere, prepareAgentEntitlementScope,
  type AgentEntitlementScope } from '../../agent-list.js'
import {
  publishAudiencesFor,
  resolveAgentPublishability,
  resolveListingManageAuthority,
  type AgentStoreDeps,
} from '../authority.js'
import { OPEN_VERSION_STATUSES } from '../catalogue/manage.js'
import { listingAvatarPath } from '../catalogue/presenter.js'
import { AGENT_STORE_AGENT_NOT_FOUND, AgentStoreError } from '../errors.js'
import { agentListingManageCandidatesWhere, agentListingVisibleWhere, agentStoreViewerOf } from '../visibility.js'
import { gateItemsOf } from './findings.js'
import { loadGateRows } from './gate.js'
import { readAgentStoreOrigin } from './origin.js'

/**
 * An agent's relation to the store, the agent picker behind "Publish an
 * agent", and Yours (docs/plans/2026-10-05-agent-store/04-ui.md → §1, §6).
 */

const AGENT_SELECT = {
  executionMode: true,
  id: true,
  localInferenceBindingId: true,
  name: true,
  organizationId: true,
  ownerUserId: true,
  parentAgentId: true,
  provider: true,
  role: true,
  systemManaged: true,
  teamId: true,
  toolPolicy: true,
  visibility: true,
} as const

type AgentRow = {
  executionMode: string
  id: string
  localInferenceBindingId: string | null
  name: string
  organizationId: string | null
  ownerUserId: string | null
  parentAgentId: string | null
  provider: string | null
  role: string
  systemManaged: boolean
  teamId: string | null
  toolPolicy: unknown
  visibility: string
}

/** The Agents page's own entitlement, built-in agents included: a reader sees here what they see there. */
const entitledAgentsWhere = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  live?: LiveEntitlements) => {
  const viewer = agentStoreViewerOf(actor)
  const scope = await prepareAgentEntitlementScope(prisma, {
    sourceActor: actor,
    includeSystemManaged: true,
    includeUnbound: isAdminActor(actor),
    organizationId: viewer.organizationId,
    teamId: viewer.teamId,
    userId: viewer.userId,
  }, live)
  return scope ? buildAgentEntitlementWhere(scope) : null
}

/**
 * Whether this person may publish this agent, with the reason when not: what
 * the agent is first (a built-in agent, a helper, an external product, a local
 * model), then whether they may edit it and read its Documents home.
 */
export const projectAgentPublishStanding = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  agent: AgentRow,
  entitlements: LiveEntitlements,
  readFacts?: AgentEditReadFacts,
): Promise<{ manages: boolean; reason: AgentStoreNotPublishableReason | null }> => {
  const structural = resolveAgentPublishability(agent)
  if (!structural.publishable) return { manages: false, reason: structural.reason }
  const edit = await resolveAgentEditAuthority(prisma, {
    organizationId: actor.tenant.organizationId,
    teamId: agentStoreViewerOf(actor).teamId,
    userId: actor.actor.actorId, readFacts,
    ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}),
  }, agent, entitlements)
  const manages = edit.canEdit && await deps.canReadAgentDocumentsHome(actor, agent.id, entitlements)
  return { manages, reason: manages ? null : 'not_yours_to_edit' }
}

/**
 * The request's own admitted authority. A UOA read rebuilt from the session's
 * identity fields has no assurance resolver and reads as a refusal, which told
 * every owner in a UOA organisation that their agent was not theirs to publish.
 */
const liveEntitlementsOf = (prisma: PrismaClient, actor: AuthorizedActionContext): Promise<LiveEntitlements> =>
  resolveOriginalActorEntitlements(prisma, actor)

/** `GET /api/agents/:agentId/store` — may read the agent: publishing and origin in one read. */
export const getAgentStorePublication = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  prepared?: { scope: AgentEntitlementScope; live: LiveEntitlements },
): Promise<AgentStorePublication> => {
  const live = prepared?.live ?? await liveEntitlementsOf(prisma, actor)
  const where = actor.actor.actorType === 'user'
    ? prepared ? buildAgentEntitlementWhere(prepared.scope) : await entitledAgentsWhere(prisma, actor, live) : null
  const agent = where
    ? await prisma.agent.findFirst({
      select: AGENT_SELECT, where: { AND: [where, { id: agentId }] },
    })
    : null
  if (!agent) throw new AgentStoreError(AGENT_STORE_AGENT_NOT_FOUND, 'Agent not found')
  const viewer = agentStoreViewerOf(actor)
  const [standing, listing] = await Promise.all([
    projectAgentPublishStanding(prisma, deps, actor, agent, live),
    prisma.agentListing.findUnique({
      select: {
        audience: true, id: true, name: true, publishedVersion: { select: { number: true } }, slug: true, status: true,
        teamId: true,
      },
      where: { sourceAgentId: agent.id },
    }),
  ])
  const manages = standing.manages && listing?.teamId === viewer.teamId
  const [visible, open, origin] = await Promise.all([
    listing && !manages
      ? prisma.agentListing.count({ where: { AND: [agentListingVisibleWhere(viewer), { id: listing.id }] } })
      : 0,
    listing && manages
      ? prisma.agentListingVersion.findFirst({
        select: { id: true, number: true, status: true },
        where: { listingId: listing.id, status: { in: [...OPEN_VERSION_STATUSES] } },
      })
      : null,
    readAgentStoreOrigin(prisma, deps, actor, {
      id: agent.id,
      organizationId: viewer.organizationId,
      teamId: viewer.teamId,
      toolPolicy: agent.toolPolicy,
    }),
  ])
  return {
    audiences: standing.manages ? publishAudiencesFor(actor) : [],
    listing: listing && (manages || visible > 0)
      ? {
        audience: listing.audience,
        name: listing.name,
        slug: listing.slug,
        status: listing.status,
        version: listing.publishedVersion?.number ?? null,
      }
      : null,
    notPublishableReason: standing.reason,
    openVersion: open,
    origin,
    publishable: standing.manages,
  }
}

/**
 * `GET /api/agent-store/publishable-agents` — the agents of the selected team
 * as the Agents page lists them (built-in ones included, spawned helpers left
 * out as that page leaves them out), each with whether this person may
 * publish it and, when not, why. Where it stands in the store is said only
 * to somebody who manages it, or for a listing everyone here can see.
 */
export const listPublishableAgents = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  /**
   * The picker's first page: its search in the database, built-in agents (which
   * it never offers) left out, `limit` rows, and the total. Absent, every agent
   * — what an admin bundle from before the page asks.
   */
  page?: { limit: number; q?: string },
): Promise<AgentStorePublishableAgentsResponse> => {
  if (actor.actor.actorType !== 'user') return { agents: [], ...(page ? { total: 0 } : {}) }
  const where = await entitledAgentsWhere(prisma, actor)
  if (!where) return { agents: [], ...(page ? { total: 0 } : {}) }
  const viewer = agentStoreViewerOf(actor)
  const literal = page?.q?.replace(/[\\%_]/g, (character) => `\\${character}`)
  const narrowed: Prisma.AgentWhereInput = { AND: [where, { parentAgentId: null },
    ...(page ? [{ systemManaged: false }] : []),
    ...(literal ? [{ OR: [
      { name: { contains: literal, mode: 'insensitive' as const } },
      { role: { contains: literal, mode: 'insensitive' as const } },
    ] }] : [])] }
  const [agents, entitlements, total] = await Promise.all([
    prisma.agent.findMany({
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: AGENT_SELECT,
      where: narrowed,
      ...(page ? { take: page.limit } : {}),
    }),
    liveEntitlementsOf(prisma, actor),
    page ? prisma.agent.count({ where: narrowed }) : Promise.resolve(undefined),
  ])
  const listings = await prisma.agentListing.findMany({
    select: {
      id: true,
      sourceAgentId: true,
      status: true,
      teamId: true,
      audience: true,
      versions: { select: { status: true }, where: { status: { in: [...OPEN_VERSION_STATUSES] } } },
    },
    where: { sourceAgentId: { in: agents.map((agent) => agent.id) } },
  })
  const listingOf = new Map(listings.map((listing) => [listing.sourceAgentId, listing]))
  const rows: AgentStorePublishableAgentsResponse['agents'] = []
  for (const agent of agents) {
    const standing = await projectAgentPublishStanding(prisma, deps, actor, agent, entitlements)
    const listing = listingOf.get(agent.id)
    const manages = standing.manages && listing?.teamId === viewer.teamId
    const shown = listing !== undefined && (manages || listing.status === 'listed') ? listing : null
    rows.push({
      agentId: agent.id,
      listingAudience: shown?.audience ?? null,
      listingStatus: shown?.status ?? null,
      name: agent.name,
      notPublishableReason: standing.reason,
      openVersionStatus: manages ? listing?.versions[0]?.status ?? null : null,
      publishable: standing.manages,
      role: agent.role,
    })
  }
  return { agents: rows, ...(total === undefined ? {} : { total }) }
}

/** The first words of a reviewer's note or reason, for the row that quotes it. */
const firstWords = (text: string | null): string | null => {
  const flat = text?.replace(/\s+/g, ' ').trim() ?? ''
  if (flat === '') return null
  return flat.length > 120 ? `${flat.slice(0, 119)}…` : flat
}

/**
 * `GET /api/agent-store/mine` — every listing of the selected team that this
 * person manages, decided per row by `resolveListingManageAuthority`, newest
 * first, each with its open version's gate counts and a reviewer's words when
 * the row's state is one of theirs.
 */
export const listMyListings = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
): Promise<AgentStoreMineResponse> => ({
  listings: await presentMine(prisma, deps, actor, await prisma.agentListing.findMany({
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    select: MINE_SELECT,
    where: agentListingManageCandidatesWhere(agentStoreViewerOf(actor)),
  })),
})

/**
 * Yours, a page at a time, newest first. The page is cut in the database over
 * the listings this person could manage — ones they created, ones whose agent
 * is theirs, a team-owned agent's for its team's members, and every one of the
 * team's for an organisation owner or admin — and the full manage decision
 * then runs only for the rows on the page. A row it refuses is left out, so a
 * page can be short; the list pages forwards (`backward: 'trail'` on the client).
 */
export const listMyListingsPage = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  query: { limit: number; cursor?: string },
): Promise<{ data: AgentStoreMineResponse['listings']; meta: PaginationMeta }> => {
  const viewer = agentStoreViewerOf(actor)
  const cursor = decodeKeysetCursor(query.cursor)
  const could: Prisma.AgentListingWhereInput = isAdminActor(actor) ? {} : { OR: [
    { createdByUserId: viewer.userId },
    { sourceAgentId: { in: (await prisma.agent.findMany({ select: { id: true }, where: {
      organizationId: viewer.organizationId, deletedAt: null, systemManaged: false,
      OR: [{ ownerUserId: viewer.userId }, { visibility: 'team', ownerUserId: null }],
    } })).map((agent) => agent.id) } },
  ] }
  const boundary: Prisma.AgentListingWhereInput = cursor ? { OR: [
    { updatedAt: { lt: cursor.createdAt } },
    { updatedAt: cursor.createdAt, id: { lt: cursor.id } },
  ] } : {}
  const candidates = await prisma.agentListing.findMany({
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: MINE_SELECT,
    take: query.limit + 1,
    where: { AND: [agentListingManageCandidatesWhere(viewer), could, boundary] },
  })
  const hasMore = candidates.length > query.limit
  const onPage = candidates.slice(0, query.limit)
  const last = onPage.at(-1)
  return {
    data: await presentMine(prisma, deps, actor, onPage),
    meta: {
      hasMore,
      nextCursor: hasMore && last ? encodeKeysetCursor({ createdAt: last.updatedAt, id: last.id }) : null,
      prevCursor: null,
    },
  }
}

const MINE_SELECT = {
  audience: true, avatarAttachmentId: true, avatarBackgroundColor: true, createdByUserId: true, id: true,
  name: true, organizationId: true, publishedVersion: { select: { number: true } }, removalReason: true, role: true,
  slug: true, sourceAgentId: true, status: true, teamId: true, updatedAt: true,
  versions: {
    orderBy: { number: 'desc' },
    select: { audience: true, id: true, number: true, reviewNote: true, status: true, updatedAt: true },
    take: 1,
  },
} as const satisfies Prisma.AgentListingSelect

type MineCandidate = Prisma.AgentListingGetPayload<{ select: typeof MINE_SELECT }>

/** Each candidate this person manages, decided per row, with its gate counts and a reviewer's words. */
const presentMine = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  candidates: MineCandidate[],
): Promise<AgentStoreMineResponse['listings']> => {
  const listings: AgentStoreMineResponse['listings'] = []
  for (const listing of candidates) {
    const authority = await resolveListingManageAuthority(prisma, deps, actor, listing)
    if (!authority.manages) continue
    const latest = listing.versions[0] ?? null
    const open = latest && (OPEN_VERSION_STATUSES as readonly string[]).includes(latest.status) ? latest : null
    const gate = open ? await gateCountsOf(prisma, open) : null
    const reviewersWord = latest && (latest.status === 'changes_requested' || latest.status === 'rejected')
    const note = listing.status === 'removed'
      ? firstWords(listing.removalReason)
      : reviewersWord ? firstWords(latest.reviewNote) : null
    listings.push({
      agentId: authority.sourceAgentAlive ? listing.sourceAgentId : null,
      audience: listing.audience,
      avatarBackgroundColor: listing.avatarBackgroundColor,
      avatarUrl: listing.avatarAttachmentId ? listingAvatarPath(listing.slug) : null,
      name: listing.name,
      note,
      openVersion: open && gate ? { id: open.id, number: open.number, status: open.status, ...gate } : null,
      role: listing.role,
      slug: listing.slug,
      status: listing.status,
      updatedAt: (latest && latest.updatedAt > listing.updatedAt ? latest.updatedAt : listing.updatedAt).toISOString(),
      version: listing.publishedVersion?.number ?? null,
    })
  }
  return listings
}

/** How much is left to fix and to decide on an open version: the gate's own counts over its items. */
const gateCountsOf = async (
  prisma: PrismaClient,
  version: { audience: AgentStoreAudience; id: string },
): Promise<{ toDecide: number; toFix: number }> => {
  const { decisions, items } = await loadGateRows(prisma, version.id)
  const { toDecide, toFix } = evaluateAgentStoreGate({
    audience: version.audience,
    audienceAllowed: true,
    items: gateItemsOf(items, decisions, version.audience),
    listingComplete: true,
    preparing: false,
  })
  return { toDecide, toFix }
}
