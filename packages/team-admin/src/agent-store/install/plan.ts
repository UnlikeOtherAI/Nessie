import type { PrismaClient } from '@prisma/client'
import type { AgentInstallPlan, AgentListingModelHint, AuthorizedActionContext } from '@nessie/schemas'

import { isModelPairSelectableAtScope, loadScopeDisabledModelPairs } from '../../inference-model-availability.js'
import { resolveModelTierCascade } from '../../model-tiers-cascade.js'
import type { AgentStoreDeps } from '../authority.js'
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
 * The recommendation resolved here: this team's model for the level the agent
 * stood at, when this team uses levels; else the same model, when this team
 * may choose it; else none. Availability is the one authority, and the write
 * checks it again (`assertAgentModelSelection`).
 */
export const resolveRecommendedModel = async (
  prisma: PrismaClient,
  place: { organizationId: string; teamId: string },
  hint: AgentListingModelHint | null,
): Promise<AgentInstallPlan['model']> => {
  if (!hint) return null
  const [tiers, disabled] = await Promise.all([
    resolveModelTierCascade(prisma, place),
    loadScopeDisabledModelPairs(prisma, place.organizationId, place.teamId),
  ])
  const enabledTiers = tiers.resolved.value?.enabled ? tiers.resolved.value.tiers : []
  const level = hint.tierLevel === null ? undefined : enabledTiers.find((tier) => tier.level === hint.tierLevel)
  const candidates = [
    ...(level ? [{ model: level.model, provider: level.provider }] : []),
    { model: hint.model, provider: hint.provider },
  ]
  return candidates.find((pair) => isModelPairSelectableAtScope(disabled, pair.provider, pair.model)) ?? null
}

/** `GET /api/agent-store/listings/:slug/install-plan` — sees it. */
export const buildInstallPlan = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<AgentInstallPlan> => {
  const { listing, version } = await loadListedVersion(prisma, actor, slug)
  const viewer = agentStoreViewerOf(actor)
  const [team, model, apps] = await Promise.all([
    prisma.team.findUnique({ select: { name: true }, where: { id: viewer.teamId } }),
    resolveRecommendedModel(prisma, viewer, version.config.model),
    deps.resolveAppNeeds(actor, version.config.apps),
  ])
  return {
    apps,
    counts: version.counts,
    grants: version.config.grants,
    model,
    modelHint: version.config.model,
    name: listing.name,
    teamName: team?.name ?? null,
    tools: version.config.tools,
  }
}
