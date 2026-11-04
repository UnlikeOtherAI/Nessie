import { HumanAuthorityDeferredError } from '../human-authority.js'
import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, type PersonalInferenceRunSnapshot } from '@nessie/schemas'
import { prepareLocalInferenceBindingActivation, consumeLocalInferenceBindingAuthority,
  lockLocalInferenceSelectionAuthority, personalInferenceScopePolicyRefusal, localInferenceTeamShareAllows,
  preparePersonalInferenceRunAuthority, consumePersonalInferenceRunAuthority, personalInferenceAuthorityIsUnavailable } from '@nessie/team-admin'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Three original sources remain independent: selecting editor, host delegate and requesting run.
 * On a computer shared with the team, the run proof is the asking teammate's own (`requesterUserId`),
 * while the editor proof stays the computer owner's, and the share itself is read again at dispatch.
 */
export async function prepareRunLocalInferenceSource(deps: ExecutionDependencies, context: RunContext,
  input: { bindingId: string; ownerUserId: string; teamId: string; policyVersion: number;
    pin?: PersonalInferenceRunSnapshot | null; editorWasBound: boolean
    teamShare?: { agentId: string; hostId: string; requesterUserId: string } }) {
  const origin = context.originalHumanActor
  const actor = origin ? AuthorizedActionContextSchema.parse(origin) : undefined
  const runProof = await preparePersonalInferenceRunAuthority({ actor,
    organizationId: context.channel.organizationId, teamId: input.teamId,
    ownerUserId: input.teamShare?.requesterUserId ?? input.ownerUserId,
    bound: input.editorWasBound, humanAuthority: deps.humanAuthorityAdmission })
  const scope = { bindingId: input.bindingId, organizationId: context.channel.organizationId,
    editorUserId: input.ownerUserId, teamId: input.teamId, config: deps.personalInferenceConfig, status: 'active' as const }
  const prepared = await prepareLocalInferenceBindingActivation(deps.prisma, scope,
    { humanAuthority: deps.humanAuthorityAdmission })
  const current = await consumeLocalInferenceBindingAuthority(deps.prisma, scope, prepared)
  const lockSourceAuthority = (tx: Prisma.TransactionClient) => lockLocalInferenceSelectionAuthority(tx, prepared)
  const sourceStillAuthorized = async (tx: Prisma.TransactionClient) => {
    try {
      const live = await consumeLocalInferenceBindingAuthority(tx, scope, prepared)
      await consumePersonalInferenceRunAuthority(tx, runProof)
      if (input.teamShare && !await localInferenceTeamShareAllows(tx, { agentId: input.teamShare.agentId,
        hostId: input.teamShare.hostId, organizationId: scope.organizationId, teamId: input.teamId })) return false
      return !await personalInferenceScopePolicyRefusal(tx, { organizationId: scope.organizationId,
        teamId: input.teamId, ownerUserId: input.ownerUserId, policyVersion: input.policyVersion,
        entitlements: live.entitlements })
    } catch (error) {
      deferUnavailablePersonalAuthority(error)
      return false
    }
  }
  return { ...current, lockSourceAuthority, sourceStillAuthorized }
}

export function deferUnavailablePersonalAuthority(error: unknown): void {
  if (personalInferenceAuthorityIsUnavailable(error)) throw new HumanAuthorityDeferredError('unavailable')
}
