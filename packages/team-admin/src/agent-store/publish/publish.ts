import { auditAgentStoreMutation } from '../audit.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AgentListingCounts, AgentStoreAudience, AuthorizedActionContext } from '@nessie/schemas'

import { alertReviewersOfSubmission } from '../alerts.js'
import { publishAudiencesFor, type AgentStoreAuthorityDeps } from '../authority.js'
import { parseListingCounts } from '../catalogue/presenter.js'
import { enqueuePortraitDraws, portraitJobOrigin } from '../../agent-portrait-redraw.js'
import { missingListingPresets } from '../../agent-portrait-stock.js'
import { AgentSnapshotConfigSchema } from '../snapshot-config.js'
import { evaluatePublishGate, lockEditableVersion } from './gate.js'
import { countsOfItems, loadManagedVersion } from './version-rows.js'

/**
 * Publishing and submitting (docs/plans/2026-10-05-agent-store/
 * 03-architecture.md → "Publishing, submitting, deciding"). Both take the
 * version's row lock, recompute the gate from the items' current digests and
 * refuse unless it passes (invariant 5), and both delete the originals in the
 * same transaction, so nothing a reviewer or an installer can read has one.
 */

export type PublishOutcome = {
  audience: AgentStoreAudience
  counts: AgentListingCounts
  gateDigest: string
  listingId: string
  number: number
  slug: string
  status: 'published' | 'in_review'
  versionId: string
}

/**
 * The original texts, where they came from, and the ticks: the publisher's
 * alone, gone once the version leaves them.
 */
export const clearOriginals = async (tx: Prisma.TransactionClient, versionId: string): Promise<void> => {
  await tx.agentListingItem.updateMany({ data: { sourceRef: Prisma.DbNull, sourceText: null }, where: { versionId } })
  await tx.agentListingVersion.update({ data: { selection: Prisma.DbNull }, where: { id: versionId } })
}

/**
 * Lists a version: the previous published version becomes `superseded` first
 * — one published version per listing, held by a partial unique index — then
 * this one is `published`; excluded items are deleted and the listing takes
 * the version's words, audience, picture and pointer. Shared by a direct
 * publish and a reviewer's approval, which passes who approved it.
 *
 * Listing also asks for the listing's stock portraits in every house style it
 * lacks (docs/standards/agent-portraits.md), drawn in the background and paid
 * by whoever listed it: the publishing team, or the reviewer's for a public
 * listing.
 */
export const listVersionInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    gateDigest: string
    listedBy: AuthorizedActionContext
    listingId: string
    review?: { reviewedByUserId: string }
    versionId: string
  },
): Promise<AgentListingCounts> => {
  const now = new Date()
  await tx.agentListingVersion.updateMany({
    data: { status: 'superseded' },
    where: { id: { not: input.versionId }, listingId: input.listingId, status: 'published' },
  })
  await tx.agentListingItem.deleteMany({ where: { included: false, versionId: input.versionId } })
  await tx.agentListingItem.updateMany({
    data: { sourceRef: Prisma.DbNull, sourceText: null },
    where: { versionId: input.versionId },
  })
  const items = await tx.agentListingItem.findMany({
    select: { included: true, kind: true, memoryKind: true },
    where: { versionId: input.versionId },
  })
  const counts = countsOfItems(items)
  const version = await tx.agentListingVersion.update({
    data: {
      counts: counts as Prisma.InputJsonValue,
      gateDigest: input.gateDigest,
      publishedAt: now,
      selection: Prisma.DbNull,
      status: 'published',
      ...(input.review
        ? {
          reviewDecision: 'approve',
          reviewNote: null,
          reviewedAt: now,
          reviewedByUserId: input.review.reviewedByUserId,
        }
        : {}),
    },
    select: {
      audience: true,
      avatarAttachmentId: true,
      category: true,
      config: true,
      description: true,
      name: true,
      role: true,
      showPublisher: true,
      summary: true,
    },
    where: { id: input.versionId },
  })
  const config = AgentSnapshotConfigSchema.parse(version.config)
  await tx.agentListing.update({
    data: {
      audience: version.audience,
      avatarAttachmentId: version.avatarAttachmentId,
      avatarBackgroundColor: config.avatarBackgroundColor,
      category: version.category,
      description: version.description,
      name: version.name,
      publishedVersionId: input.versionId,
      removalReason: null,
      removedAt: null,
      removedByUserId: null,
      role: version.role,
      showPublisher: version.showPublisher,
      status: 'listed',
      summary: version.summary,
      withdrawnAt: null,
      withdrawnByUserId: null,
    },
    where: { id: input.listingId },
  })
  const billingTeamId = input.listedBy.tenant.teamId
  if (billingTeamId) {
    const origin = portraitJobOrigin(input.listedBy)
    await enqueuePortraitDraws(tx, {
      billing: { organizationId: input.listedBy.tenant.organizationId, teamId: billingTeamId, ...(origin ? { origin } : {}) },
      requestId: input.listedBy.actionContext.requestId,
      targets: (await missingListingPresets(tx, input.listingId))
        .map((preset) => ({ kind: 'listing' as const, listingId: input.listingId, preset })),
    })
  }
  return counts
}

/**
 * `POST /api/agent-store/versions/:versionId/publish` — listed at once for a
 * team or an organisation; sent to a super-admin for Public, and for every
 * audience once a super-admin has removed the listing.
 */
export const publishOrSubmitVersion = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  versionId: string,
): Promise<PublishOutcome> => {
  const { listing } = await loadManagedVersion(prisma, deps, actor, versionId)
  return prisma.$transaction(async (tx) => {
    const status = await lockEditableVersion(tx, versionId)
    // Read again under the lock: the words and audience the gate judges are the ones being published.
    const current = await tx.agentListingVersion.findUniqueOrThrow({
      select: { audience: true, description: true, name: true, number: true, summary: true },
      where: { id: versionId },
    })
    const gate = await evaluatePublishGate(tx, versionId, {
      audience: current.audience,
      audienceAllowed: publishAudiencesFor(actor).includes(current.audience),
      status,
      words: current,
    })
    // Serialize the removal flag with publication. A moderation removal may
    // have committed since the authority read above; its requirement wins.
    await tx.$queryRaw`SELECT id FROM agent_listings WHERE id = ${listing.id}::uuid FOR UPDATE`
    const liveListing = await tx.agentListing.findUniqueOrThrow({
      where: { id: listing.id }, select: { requiresReview: true },
    })
    const review = current.audience === 'global' || liveListing.requiresReview
    if (!review) {
      const counts = await listVersionInTransaction(tx, {
        gateDigest: gate.digest, listedBy: actor, listingId: listing.id, versionId,
      })
      await auditAgentStoreMutation(tx, actor, 'agent_listing.published', listing.id, {
        audience: current.audience, counts, gateDigest: gate.digest, number: current.number, versionId,
      })
      return {
        audience: current.audience, counts, gateDigest: gate.digest, listingId: listing.id, number: current.number,
        slug: listing.slug, status: 'published' as const, versionId,
      }
    }
    await clearOriginals(tx, versionId)
    const submitted = await tx.agentListingVersion.update({
      data: {
        gateDigest: gate.digest,
        status: 'in_review',
        submittedAt: new Date(),
        submittedByUserId: actor.actor.actorId,
      },
      select: { counts: true },
      where: { id: versionId },
    })
    await alertReviewersOfSubmission(tx, { submittedByUserId: actor.actor.actorId, versionId })
    await auditAgentStoreMutation(tx, actor, 'agent_listing.submitted', listing.id, {
      audience: current.audience, counts: parseListingCounts(submitted.counts),
      gateDigest: gate.digest, number: current.number, versionId,
    })
    return {
      audience: current.audience,
      counts: parseListingCounts(submitted.counts),
      gateDigest: gate.digest,
      listingId: listing.id,
      number: current.number,
      slug: listing.slug,
      status: 'in_review' as const,
      versionId,
    }
  })
}
