import { LOCAL_INFERENCE_ENABLED_SETTING_KEY, resolveLiveEntitlementDecision,
  resolveScopedSetting } from '@nessie/runtime'
import type { RunLocalInferenceResolution } from './local-inference-binding.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** Every executor inference source keeps the existing selected-team setting and revocation generation. */
export const localInferenceScopePolicyRefusal = async (
  deps: ExecutionDependencies, context: RunContext, input: { ownerUserId: string; policyVersion: number },
): Promise<Extract<RunLocalInferenceResolution, { kind: 'unavailable' }> | null> => {
  const [policy, entitlement, version] = await Promise.all([
    resolveScopedSetting<boolean>(deps.prisma, {
      organizationId: context.channel.organizationId,
      // A built-in has no team of its own; its person's setting is read in the run's team.
      ...(context.channel.owningTeamId ? { teamId: context.channel.owningTeamId } : {}),
      userId: input.ownerUserId,
    }, LOCAL_INFERENCE_ENABLED_SETTING_KEY),
    resolveLiveEntitlementDecision(deps.prisma, {
      allowStoredIdentity: true,
      organizationId: context.channel.organizationId,
      userId: input.ownerUserId,
    }),
    deps.prisma.localInferencePolicyVersion.findUnique({
      where: { organizationId: context.channel.organizationId },
      select: { version: true },
    }),
  ])
  if (entitlement.status === 'unavailable') {
    return { kind: 'unavailable', reason: 'Local access cannot be verified right now' }
  }
  if (entitlement.status === 'denied' || policy.value !== true) {
    return { kind: 'unavailable', reason: 'Local models are no longer enabled for this work' }
  }
  if ((version?.version ?? 0) !== input.policyVersion) {
    return { kind: 'unavailable', reason: 'Local model policy changed; select the model again' }
  }
  return null
}
