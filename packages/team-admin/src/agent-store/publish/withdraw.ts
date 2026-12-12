import { auditAgentStoreMutation } from '../audit.js'
import type { PrismaClient } from '@prisma/client'
import type { AgentListingStatus, AgentStoreAudience, AuthorizedActionContext } from '@nessie/schemas'

import { alertPeopleBehindListing } from '../alerts.js'
import {
  isAgentStoreReviewer,
  resolveListingManageAuthority,
  type AgentStoreAuthorityDeps,
} from '../authority.js'
import { LISTING_FACTS_SELECT, listingNotFound } from '../catalogue/reader.js'
import { AgentStoreError } from '../errors.js'
import { agentListingVisibleWhere, readAgentStoreReader } from '../visibility.js'

/**
 * Taking a listing down (docs/plans/2026-10-05-agent-store/01-product.md →
 * P7). Agents already added keep working either way: they are copies.
 */

export type ListingTakenDown = {
  audience: AgentStoreAudience | null
  /** False when the listing was already down: a repeated press changes nothing and records nothing. */
  changed: boolean
  listingId: string
  publishedVersionId: string | null
  slug: string
  status: AgentListingStatus
}

/**
 * `POST /api/v1/agents/agent-store/listings/:slug/withdraw` — the listing's managers, or
 * an owner or admin of the publishing organisation: from the listing's team,
 * or from any of its teams for an organisation or public listing, which is not
 * team content. Anybody else reads the listing as missing.
 */
export const withdrawListing = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<ListingTakenDown> => {
  const listing = await prisma.agentListing.findFirst({
    select: LISTING_FACTS_SELECT,
    where: { organizationId: actor.tenant.organizationId, slug },
  })
  if (!listing) throw listingNotFound()
  const authority = await resolveListingManageAuthority(prisma, deps, actor, listing)
  if (!authority.canWithdraw) throw listingNotFound()
  const unchanged = async (): Promise<ListingTakenDown> => ({
    audience: null,
    changed: false,
    listingId: listing.id,
    publishedVersionId: listing.publishedVersionId,
    slug,
    status: (await prisma.agentListing.findUniqueOrThrow({
      select: { status: true }, where: { id: listing.id },
    })).status,
  })
  if (listing.status !== 'listed') return unchanged()
  const changed = await prisma.$transaction(async (tx) => {
    const withdrawn = await tx.agentListing.updateMany({
      data: { audience: null, status: 'withdrawn', withdrawnAt: new Date(), withdrawnByUserId: actor.actor.actorId },
      where: { id: listing.id, status: 'listed' },
    })
    if (withdrawn.count === 0) return false
    await auditAgentStoreMutation(tx, actor, 'agent_listing.withdrawn', listing.id, {
      audience: listing.audience, publishedVersionId: listing.publishedVersionId,
    })
    return true
  })
  if (!changed) return unchanged()
  return {
    audience: listing.audience,
    changed: true,
    listingId: listing.id,
    publishedVersionId: listing.publishedVersionId,
    slug,
    status: 'withdrawn',
  }
}

/**
 * `POST /api/v1/agents/agent-store/listings/:slug/remove` — a super-admin takes a public
 * listing down with a reason its publisher is shown and alerted to. From then
 * on every new version of it, whatever its audience, waits for a super-admin.
 */
export const removeListing = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  slug: string,
  reason: string,
): Promise<ListingTakenDown> => {
  if (!(await isAgentStoreReviewer(prisma, actor))) {
    throw new AgentStoreError('AGENT_STORE_REVIEWER_REQUIRED', 'Only Nessie staff can remove a listing.')
  }
  const listing = await prisma.agentListing.findFirst({
    select: {
      ...LISTING_FACTS_SELECT,
      publishedVersion: { select: { createdByUserId: true, id: true, submittedByUserId: true } },
    },
    where: { AND: [agentListingVisibleWhere(await readAgentStoreReader(prisma, actor)), { audience: 'global', slug }] },
  })
  if (!listing?.publishedVersion) throw listingNotFound()
  const publishedVersion = listing.publishedVersion
  return prisma.$transaction(async (tx) => {
    const removed = await tx.agentListing.updateMany({
      data: {
        audience: null,
        removalReason: reason,
        removedAt: new Date(),
        removedByUserId: actor.actor.actorId,
        requiresReview: true,
        status: 'removed',
      },
      where: { id: listing.id, status: 'listed' },
    })
    if (removed.count === 0) throw listingNotFound()
    await alertPeopleBehindListing(tx, { listing, reason: 'removed', version: publishedVersion })
    await auditAgentStoreMutation(tx, actor, 'agent_listing.removed', listing.id, {
      audience: listing.audience, publishedVersionId: publishedVersion.id,
    })
    return {
      audience: 'global',
      changed: true,
      listingId: listing.id,
      publishedVersionId: publishedVersion.id,
      slug,
      status: 'removed',
    }
  })
}
