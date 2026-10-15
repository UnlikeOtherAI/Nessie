import type { Prisma, PrismaClient } from '@prisma/client'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY, resolveLiveEntitlementDecision,
  resolveScopedSetting } from '@nessie/runtime'

/** A saved executor source remains bound to the selected team's live policy generation. */
export const personalInferenceScopePolicyRefusal = async (prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; ownerUserId: string; policyVersion: number },
): Promise<string | null> => {
  const [policy, entitlement, version] = await Promise.all([
    resolveScopedSetting<boolean>(prisma, { organizationId: input.organizationId,
      teamId: input.teamId, userId: input.ownerUserId }, LOCAL_INFERENCE_ENABLED_SETTING_KEY),
    resolveLiveEntitlementDecision(prisma, { allowStoredIdentity: true,
      organizationId: input.organizationId, userId: input.ownerUserId }),
    prisma.localInferencePolicyVersion.findUnique({ where: { organizationId: input.organizationId },
      select: { version: true } }),
  ])
  if (entitlement.status === 'unavailable') return 'Local access cannot be verified right now'
  if (entitlement.status !== 'allowed' || policy.value !== true) {
    return 'Local models are no longer enabled for this work'
  }
  if ((version?.version ?? 0) !== input.policyVersion) return 'Local model policy changed; select the model again'
  return null
}
