import type { InferenceRoutingProfile, Prisma } from '@prisma/client'
import { isDeepStrictEqual } from 'node:util'
import { asJsonValue, mapRoutingProfileRecord } from './inference-control-plane-core.js'

/** Serialize only the approved route and curation, never credentials or job inputs. */
const snapshotOf = (profile: InferenceRoutingProfile): Prisma.InputJsonValue => {
  const record = mapRoutingProfileRecord(profile)
  const snapshot = {
    label: record.label, mode: record.mode, routeGraph: record.routeGraph,
    streamPolicy: record.streamPolicy, toolMediatorProfileId: record.toolMediatorProfileId,
    guidance: record.guidance, intendedUses: record.intendedUses, limitations: record.limitations,
    costSource: profile.costSource, costUnit: profile.costUnit,
    estimatedUnitCost: profile.estimatedUnitCost?.toNumber(),
    pricingCurrency: profile.pricingCurrency,
    pricingAsOf: profile.pricingAsOf?.toISOString(),
    latencyExpectation: record.latencyExpectation, dataHandling: record.dataHandling,
  }
  return asJsonValue(Object.fromEntries(Object.entries(snapshot).filter(([, value]) => value !== undefined)))
}

/** Serialize edits and approval so concurrent requests cannot publish mismatched snapshots. */
export const lockRoutingProfile = async (tx: Prisma.TransactionClient, profileId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`inference-profile:${profileId}`}, 0))`
}

/** Called under the profile lock. Existing job pins are never rewritten. */
export const publishRoutingProfileRevision = async (
  tx: Prisma.TransactionClient,
  profile: InferenceRoutingProfile,
  actorId: string,
): Promise<InferenceRoutingProfile> => {
  const snapshot = snapshotOf(profile)
  const latest = await tx.inferenceRoutingProfileRevision.findFirst({
    where: { profileId: profile.id, organizationId: profile.organizationId },
    orderBy: { revision: 'desc' },
  })
  if (latest && isDeepStrictEqual(latest.snapshot, snapshot)) {
    return profile.currentRevisionId === latest.id ? profile : tx.inferenceRoutingProfile.update({
      where: { id: profile.id }, data: { currentRevisionId: latest.id },
    })
  }
  const revision = await tx.inferenceRoutingProfileRevision.create({ data: {
    profileId: profile.id, organizationId: profile.organizationId, revision: (latest?.revision ?? 0) + 1,
    snapshot, createdByActorId: actorId,
  } })
  return tx.inferenceRoutingProfile.update({ where: { id: profile.id }, data: { currentRevisionId: revision.id } })
}
