import type { PrismaClient } from '@prisma/client'
import {
  isAdminActor,
  type AgentInstallPlan, type AgentListingModelHint, type AgentModelTier, type AuthorizedActionContext,
} from '@nessie/schemas'

import { listAdmittedModelTiers } from '../../agent-model-tier-admission.js'
import { isModelLevelAdmin } from '../../model-level-access.js'
import type { AgentStoreDeps, AgentStoreModelCatalogueAccess } from '../authority.js'
import { parseListingCounts } from '../catalogue/presenter.js'
import { findVisibleListing, listingNotFound, type ListingFacts } from '../catalogue/reader.js'
import { AgentSnapshotConfigSchema, type AgentSnapshotConfig } from '../snapshot-config.js'
import { agentStoreViewerOf } from '../visibility.js'

/**
 * What the add dialog needs that depends on the reader's selected team
 * (docs/plans/2026-10-05-agent-store/04-ui.md → §3). Everything in it is a
 * recommendation or a declaration: the installer chooses every value.
 */

export type PublishedVersionForInstall = {
  config: AgentSnapshotConfig
  counts: AgentInstallPlan['counts']
  id: string
  number: number
  role: string
}

/** The listed listing and its published version, for a reader who sees it; anything else is missing. */
export const loadListedVersion = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<{ listing: ListingFacts; version: PublishedVersionForInstall }> => {
  const listing = await findVisibleListing(prisma, actor, slug)
  if (!listing?.publishedVersionId) throw listingNotFound()
  const version = await prisma.agentListingVersion.findUniqueOrThrow({
    select: { config: true, counts: true, id: true, number: true, role: true },
    where: { id: listing.publishedVersionId },
  })
  return {
    listing,
    version: {
      config: AgentSnapshotConfigSchema.parse(version.config),
      counts: parseListingCounts(version.counts),
      id: version.id,
      number: version.number,
      role: version.role,
    },
  }
}

/**
 * The tier the listing recommends, when this team is offered it and the
 * installer may choose it: the tier the agent ran on where it was published.
 * A listing published on a person's own model, or before tiers, recommends
 * none. The install checks the choice again (`assertAgentModelSelection`).
 */
export const resolveRecommendedTier = async (
  prisma: PrismaClient,
  place: { organizationId: string; teamId: string },
  hint: AgentListingModelHint | null,
  catalogue: AgentStoreModelCatalogueAccess,
  installer: { userId: string; isOrganizationAdmin: boolean },
): Promise<AgentModelTier | null> => {
  const tier = hint?.tier
  if (!tier) return null
  const offer = (await listAdmittedModelTiers(prisma, { ...catalogue, ...place })).tiers
    .find((entry) => entry.tier === tier)
  if (!offer) return null
  if (offer.access === 'everyone') return tier
  return await isModelLevelAdmin(prisma, { ...place, ...installer }) ? tier : null
}

/** `GET /api/v1/agents/agent-store/listings/:slug/install-plan` — sees it. */
export const buildInstallPlan = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<AgentInstallPlan> => {
  const { listing, version } = await loadListedVersion(prisma, actor, slug)
  const viewer = agentStoreViewerOf(actor)
  const [team, modelTier, apps] = await Promise.all([
    prisma.team.findUnique({ select: { name: true }, where: { id: viewer.teamId } }),
    resolveRecommendedTier(prisma, viewer, version.config.model, await deps.modelCatalogue(actor), {
      isOrganizationAdmin: isAdminActor(actor),
      userId: actor.actor.actorId,
    }),
    deps.resolveAppNeeds(actor, version.config.apps),
  ])
  return {
    apps,
    counts: version.counts,
    grants: version.config.grants,
    modelHint: version.config.model,
    modelTier,
    name: listing.name,
    teamName: team?.name ?? '',
    tools: version.config.tools,
  }
}
