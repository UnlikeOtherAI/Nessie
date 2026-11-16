import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AgentListingInstallRecord, type AuthorizedActionContext } from '@nessie/schemas'

import { buildAgentEntitlementWhere } from '../../agent-list.js'
import {
  resolveListingManageAuthority,
  type AgentListingManageAuthority,
  type AgentStoreAuthorityDeps,
} from '../authority.js'
import { AgentStoreError } from '../errors.js'
import {
  agentListingManageCandidatesWhere,
  agentListingVisibleWhere,
  agentStoreViewerOf,
} from '../visibility.js'

/**
 * Finding a listing for a reader. These columns decide who may read and
 * manage a listing; none of them is ever put on the wire by this module — the
 * presenter reads its own allow-list.
 */
export const LISTING_FACTS_SELECT = {
  audience: true,
  createdByUserId: true,
  id: true,
  installCount: true,
  name: true,
  organizationId: true,
  publishedVersionId: true,
  removalReason: true,
  removedAt: true,
  requiresReview: true,
  slug: true,
  sourceAgentId: true,
  status: true,
  teamId: true,
} as const

export type ListingFacts = {
  audience: 'team' | 'organization' | 'global' | null
  createdByUserId: string
  id: string
  installCount: number
  name: string
  organizationId: string
  publishedVersionId: string | null
  removalReason: string | null
  removedAt: Date | null
  requiresReview: boolean
  slug: string
  sourceAgentId: string | null
  status: 'draft' | 'listed' | 'withdrawn' | 'removed'
  teamId: string
}

export const listingNotFound = (): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_LISTING_NOT_FOUND', 'Listing not found')

/** A listing the reader can see in the store, or null — the one visibility rule, composed under `AND`. */
export const findVisibleListing = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<ListingFacts | null> => prisma.agentListing.findFirst({
  select: LISTING_FACTS_SELECT,
  where: { AND: [agentListingVisibleWhere(agentStoreViewerOf(actor)), { slug }] },
})

export type ReadableListing = {
  authority: AgentListingManageAuthority
  facts: ListingFacts
  /** Whether the reader sees it in the store; false is a manager's view of a listing nobody else sees. */
  visible: boolean
}

/**
 * A listing the reader sees, or manages: the rule the listing page and its
 * picture answer by. A manager's view is confined to the listing's own team
 * (`agentListingManageCandidatesWhere`), and anything else is a missing
 * listing — never a refusal that confirms it exists.
 */
export const findReadableListing = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<ReadableListing | null> => {
  const visible = await findVisibleListing(prisma, actor, slug)
  if (visible) {
    const authority = await resolveListingManageAuthority(prisma, deps, actor, visible)
    return { authority, facts: visible, visible: true }
  }
  const candidate = await prisma.agentListing.findFirst({
    select: LISTING_FACTS_SELECT,
    where: { AND: [agentListingManageCandidatesWhere(agentStoreViewerOf(actor)), { slug }] },
  })
  if (!candidate) return null
  const authority = await resolveListingManageAuthority(prisma, deps, actor, candidate)
  return authority.manages ? { authority, facts: candidate, visible: false } : null
}

/**
 * The live agents in the reader's selected team that came from these
 * listings and that the reader may see — the Agents page's own entitlement,
 * so a colleague's private copy is not named or counted. An install names its
 * agent by id (agents are soft-deleted); liveness and visibility are read
 * from the agents themselves.
 */
const visibleTeamInstalls = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  where: { listingId: string | { in: string[] } },
): Promise<Array<{ agentId: string; agentName: string; listingId: string; version: number }>> => {
  const viewer = agentStoreViewerOf(actor)
  const installs = await prisma.agentListingInstall.findMany({
    orderBy: { createdAt: 'asc' },
    select: { agentId: true, listingId: true, version: { select: { number: true } } },
    where: { ...where, teamId: viewer.teamId },
  })
  if (installs.length === 0) return []
  const agents = await prisma.agent.findMany({
    select: { id: true, name: true },
    where: {
      AND: [
        buildAgentEntitlementWhere({
          includeUnbound: isAdminActor(actor),
          organizationId: viewer.organizationId,
          teamId: viewer.teamId,
          userId: viewer.userId,
        }),
        { id: { in: installs.map((install) => install.agentId) } },
      ],
    },
  })
  const names = new Map(agents.map((agent) => [agent.id, agent.name]))
  return installs.flatMap((install) => {
    const agentName = names.get(install.agentId)
    return agentName
      ? [{ agentId: install.agentId, agentName, listingId: install.listingId, version: install.version.number }]
      : []
  })
}

/**
 * The listings among `listingIds` the reader's selected team already has an
 * agent from that the reader may see: "Works here" on a card never names an
 * agent the listing page cannot.
 */
export const listingsInstalledInTeam = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  listingIds: readonly string[],
): Promise<Set<string>> => {
  if (listingIds.length === 0) return new Set()
  const installs = await visibleTeamInstalls(prisma, actor, { listingId: { in: [...listingIds] } })
  return new Set(installs.map((install) => install.listingId))
}

/**
 * The agents in the reader's selected team added from this listing that the
 * reader may see — through the Agents page's own entitlement, so a colleague's
 * private copy is not named.
 */
export const teamInstallsOfListing = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  listingId: string,
): Promise<AgentListingInstallRecord[]> =>
  (await visibleTeamInstalls(prisma, actor, { listingId }))
    .map(({ agentId, agentName, version }) => ({ agentId, agentName, version }))
