import { personalInferenceScopePolicyRefusal } from '@nessie/team-admin'
import type { RunLocalInferenceResolution } from './local-inference-binding.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** Every executor inference source keeps the existing selected-team setting and revocation generation. */
export const localInferenceScopePolicyRefusal = async (
  deps: ExecutionDependencies, context: RunContext, input: { ownerUserId: string; policyVersion: number; entitlements?: import('@nessie/runtime').LiveEntitlements },
): Promise<Extract<RunLocalInferenceResolution, { kind: 'unavailable' }> | null> => {
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  if (!teamId) return { kind: 'unavailable', reason: 'Select the team for this local model' }
  const reason = await personalInferenceScopePolicyRefusal(deps.prisma, {
    ...input, organizationId: context.channel.organizationId, teamId,
  })
  return reason ? { kind: 'unavailable', reason } : null
}
