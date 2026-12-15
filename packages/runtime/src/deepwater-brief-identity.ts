import { Prisma } from '@prisma/client'
import { DeepWaterRequesterIdentitySchema, type DeepWaterRequesterIdentity } from '@nessie/schemas'
import type { DeepWaterBriefDb } from './deepwater-brief-run-record.js'
import { DEEP_WATER_PRODUCT_SLUG } from './integration-runs-mapping.js'

/** Addressing equality is never authority to replace a captured original. */
export const mayRefreshDeepWaterIdentity = (
  stored: DeepWaterRequesterIdentity, incoming: DeepWaterRequesterIdentity,
): boolean => stored.subject === incoming.subject && stored.organizationId === incoming.organizationId
  && stored.teamId === incoming.teamId && incoming.tokenVersion === stored.tokenVersion

export type DeepWaterIdentityRefresh = { refreshed: boolean; unblocked: boolean }

/** A later login may identify the same brief, but cannot renew or unblock its original source. */
export const refreshDeepWaterRunIdentity = async (
  tx: DeepWaterBriefDb,
  input: { organizationId: string; runId: string; identity: DeepWaterRequesterIdentity },
): Promise<DeepWaterIdentityRefresh> => {
  const identity = DeepWaterRequesterIdentitySchema.parse(input.identity)
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM product_integration_runs
    WHERE id = ${input.runId}::uuid AND organization_id = ${input.organizationId}::uuid
      AND product_slug = ${DEEP_WATER_PRODUCT_SLUG}
      AND uoa_identity = ${JSON.stringify(identity)}::jsonb
      AND authority_actor_context IS NOT NULL
  `)
  return { refreshed: rows.length === 1, unblocked: false }
}
