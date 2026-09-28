import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { OutcomeJobError, requireOutcomeJob, type OutcomeJobDb } from './outcome-job-authority.js'

const PinnedRoute = z.object({
  routeGraph: z.object({ stages: z.array(z.object({
    provider: z.string().min(1), model: z.string().min(1), role: z.string(),
  })).min(1) }),
  label: z.string().min(1),
  guidance: z.string().default(''),
  intendedUses: z.string().default(''),
  limitations: z.string().default(''),
  costSource: z.string().optional(),
  costUnit: z.string().optional(),
  estimatedUnitCost: z.number().nonnegative().optional(),
  pricingCurrency: z.string().optional(),
  pricingAsOf: z.string().optional(),
})

/** Read-only historical details remain inspectable after a route is disabled. */
export const parsePinnedOutcomeProfileRevision = (snapshot: Prisma.JsonValue) =>
  PinnedRoute.parse(snapshot)

export const resolveLiveProfileRoute = async (
  prisma: OutcomeJobDb,
  organizationId: string,
  routingProfileId: string,
  revisionId: string,
  requireCurrentApproval = false,
) => {
  const profile = await prisma.inferenceRoutingProfile.findFirst({
    where: { id: routingProfileId, organizationId },
  })
  const revision = await prisma.inferenceRoutingProfileRevision.findFirst({
    where: { id: revisionId, profileId: routingProfileId, organizationId },
  })
  if (!profile || !revision || !profile.enabled || profile.lifecycleStatus === 'deprecated'
    || (requireCurrentApproval && (profile.lifecycleStatus !== 'approved'
      || profile.currentRevisionId !== revision.id))) {
    throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The selected model profile is unavailable.', 409)
  }
  const pinned = PinnedRoute.parse(revision.snapshot)
  if (pinned.routeGraph.stages.length !== 1 || pinned.routeGraph.stages[0]?.role !== 'executor') {
    throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNSUPPORTED', 'This profile is not a single executable route.', 409)
  }
  const { provider, model } = pinned.routeGraph.stages[0]
  const providerRow = await prisma.inferenceProvider.findFirst({
    where: { organizationId, providerKey: provider },
  })
  if (providerRow && (!providerRow.enabled || providerRow.lifecycleStatus !== 'approved')) {
    throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The profile provider is disabled.', 409)
  }
  if (providerRow) {
    const modelRow = await prisma.inferenceModel.findFirst({
      where: { organizationId, providerId: providerRow.id, model },
    })
    if (modelRow && (!modelRow.enabled || modelRow.lifecycleStatus !== 'approved')) {
      throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The profile model is disabled.', 409)
    }
  }
  return { profileId: profile.id, revisionId: revision.id, provider, model,
    ...PinnedRoute.omit({ routeGraph: true }).parse(pinned) }
}

export const listOutcomeJobProfileOptions = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
) => {
  const { viewer } = await requireOutcomeJob(prisma, context, outcomeJobId)
  const profiles = await prisma.inferenceRoutingProfile.findMany({
    where: { organizationId: viewer.organizationId, enabled: true, lifecycleStatus: 'approved',
      mode: 'single', currentRevisionId: { not: null } },
    orderBy: { label: 'asc' },
  })
  const options = []
  for (const profile of profiles) {
    if (!profile.currentRevisionId) continue
    try {
      options.push(await resolveLiveProfileRoute(
        prisma, viewer.organizationId, profile.id, profile.currentRevisionId, true,
      ))
    } catch (error) {
      if (!(error instanceof OutcomeJobError)) throw error
    }
  }
  return options
}

/** A saved ordinary specialist selects its currently approved executable route. */
export const resolveAgentRoutingProfileRoute = async (
  prisma: OutcomeJobDb,
  organizationId: string,
  routingProfileId: string,
) => {
  const profile = await prisma.inferenceRoutingProfile.findFirst({
    where: { id: routingProfileId, organizationId }, select: { currentRevisionId: true },
  })
  if (!profile?.currentRevisionId) {
    throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The selected profile is unavailable.', 409)
  }
  return resolveLiveProfileRoute(prisma, organizationId, routingProfileId, profile.currentRevisionId, true)
}

export const assertPinnedAgentRoutingProfileRoute = (
  prisma: OutcomeJobDb, organizationId: string, routingProfileId: string, revisionId: string,
) => resolveLiveProfileRoute(prisma, organizationId, routingProfileId, revisionId)

