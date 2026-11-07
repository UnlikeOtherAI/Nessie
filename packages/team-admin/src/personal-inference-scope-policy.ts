import type { Prisma, PrismaClient } from '@prisma/client'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY, resolveLiveEntitlementDecision,
  resolveScopedSetting, liveEntitlementsMatchReader, type LiveEntitlements } from '@nessie/runtime'

/**
 * A saved executor source follows the selected team's live setting at every use.
 * The organisation's policy version is only Save's compare-and-swap token: any
 * write of the setting advances it, so comparing it here turned an unrelated
 * settings save into the loss of every saved local-model choice.
 */
export const personalInferenceScopePolicyRefusal = async (prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; ownerUserId: string; entitlements?: LiveEntitlements },
): Promise<string | null> => {
  const [policy, entitlement] = await Promise.all([
    resolveScopedSetting<boolean>(prisma, { organizationId: input.organizationId,
      teamId: input.teamId, userId: input.ownerUserId }, LOCAL_INFERENCE_ENABLED_SETTING_KEY),
    input.entitlements ? Promise.resolve(liveEntitlementsMatchReader(input.entitlements, input.organizationId,
      input.ownerUserId, input.teamId)
      ? { status: 'allowed' as const } : { status: 'denied' as const }) : resolveLiveEntitlementDecision(prisma, {
      organizationId: input.organizationId, userId: input.ownerUserId }),
  ])
  if (entitlement.status === 'unavailable') return 'Local access cannot be verified right now'
  if (entitlement.status !== 'allowed' || policy.value !== true) {
    return 'Local models are no longer enabled for this work'
  }
  return null
}
