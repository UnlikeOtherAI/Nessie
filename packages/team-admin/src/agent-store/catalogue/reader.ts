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
  readAgentStoreReader,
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
  where: { AND: [agentListingVisibleWhere(await readAgentStoreReader(prisma, actor)), { slug }] },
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
 * The listings among `listingIds` the reader's selected team already has an
 * agent from: an install of that team whose agent is not deleted. An install
 * names its agent by id (agents are soft-deleted), so liveness is read from
 * the agents themselves.
 */
export const listingsInstalledInTeam = async (
  prisma: PrismaClient,
  teamId: string,
  listingIds: readonly string[],
): Promise<Set<string>> => {
  if (listingIds.length === 0) return new Set()
  const installs = await prisma.agentListingInstall.findMany({
    select: { agentId: true, listingId: true },
    where: { listingId: { in: [...listingIds] }, teamId },
  })
  if (installs.length === 0) return new Set()
  const alive = new Set((await prisma.agent.findMany({
    select: { id: true },
    where: { deletedAt: null, id: { in: installs.map((install) => install.agentId) } },
  })).map((agent) => agent.id))
  return new Set(installs.filter((install) => alive.has(install.agentId)).map((install) => install.listingId))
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
): Promise<AgentListingInstallRecord[]> => {
  const viewer = agentStoreViewerOf(actor)
  const installs = await prisma.agentListingInstall.findMany({
    orderBy: { createdAt: 'asc' },
    select: { agentId: true, version: { select: { number: true } } },
    where: { listingId, teamId: viewer.teamId },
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
    return agentName ? [{ agentId: install.agentId, agentName, version: install.version.number }] : []
  })
}
