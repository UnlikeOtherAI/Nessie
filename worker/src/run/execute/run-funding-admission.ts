import {
  failDeepWaterHandoffStart, findDeepWaterHandoffRun, type DeepWaterHandoffRunLocator,
} from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { DeepWaterHandoffInvariantError } from '../deepwater-handoff-guard.js'
import { deferOfflineTicketStart } from './ticket-host-reconnect.js'
import { terminalizeUnstartedRun } from './unstarted-run.js'
import { localInferenceUnavailableNotice, persistRunLocalInferenceBinding,
  resolveRunLocalInferenceBinding } from './local-inference-binding.js'
import { resolveRunSubscriptionBinding,
  subscriptionUnavailableNotice } from './subscription-binding.js'
import { subscriptionReplacementCard } from './subscription-replacement-card.js'
import { runLocalInferenceScope } from './private-builtin-choice.js'
import { admitRunOrganisationModel, keepPinnedOrganisationLane } from './organisation-model.js'
import { organisationModelUnavailableNotice, organisationModelUnavailableReason } from './organisation-model-unavailable.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** Resolve and pin the existing funding lane before claiming this run. */
export const admitRunFunding = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  handoffLocator: DeepWaterHandoffRunLocator | null,
) => {
  // Which purse this run spends, decided once and pinned.
  keepPinnedOrganisationLane(context)
  const localLane = await resolveRunLocalInferenceBinding(deps, context)
  if (localLane.kind === 'unavailable') {
    if (localLane.offlineCliLastSeenAt && !handoffLocator && context.recoverFromToken === undefined
      && !context.conversationReturn && !context.boardResearchWorkId && context.run.ticketWorkId) {
      await deferOfflineTicketStart(deps.prisma, payload, localLane.offlineCliLastSeenAt)
    }
    const localOwnerUserId = runLocalInferenceScope(context).ownerUserId
    await terminalizeUnstartedRun(
      deps,
      payload,
      context,
      localInferenceUnavailableNotice({
        agentId: context.agent.id,
        isOwnerViewing:
          localOwnerUserId !== null && localOwnerUserId === payload.actorContext.actionContext.effectiveUserId,
        reason: localLane.reason,
        ...(localLane.remedy ? { remedy: localLane.remedy } : {}),
        ...(localLane.ownerStep ? { ownerStep: localLane.ownerStep } : {}),
      }),
      {
        ...(localLane.modelFailureReason ? { modelFailureReason: localLane.modelFailureReason } : {}),
        terminalMessageMetadata: {
          runRestart: { restartable: true, runId: context.run.id },
        },
      },
    )
    return null
  }
  const subscriptionLane = localLane.kind === 'local'
    ? { kind: 'ledger' as const }
    : await resolveRunSubscriptionBinding(deps, context)
  if (subscriptionLane.kind === 'unavailable') {
    // Never a quiet fallback to Ledger: that would move a person's spend onto
    // the organization without anyone agreeing to it. Fail with the remedy.
    await terminalizeUnstartedRun(
      deps,
      payload,
      context,
      subscriptionUnavailableNotice({
        isOwnerViewing:
          (subscriptionLane.ownerUserId ?? context.agent.ownerUserId) ===
            (payload.actorContext.actionContext.effectiveUserId ?? payload.actorContext.actor.actorId),
        reason: subscriptionLane.reason,
        remedy: subscriptionLane.remedy,
      }),
      { replacementCard: await subscriptionReplacementCard(deps, payload, context, subscriptionLane.replacement) },
    )
    return null
  }
  const subscriptionBinding =
    subscriptionLane.kind === 'subscription' ? subscriptionLane.binding : null
  if (localLane.kind === 'local') {
    context.run.personalInferenceSnapshot = localLane.binding.personalInference
    context.run.modelContextWindowTokens = localLane.binding.numCtx
    context.run.modelMaxOutputTokens = localLane.binding.maxOutputTokens ?? null
    await persistRunLocalInferenceBinding(deps.prisma, {
      binding: localLane.binding,
      runId: context.run.id,
    })
  }
  if (subscriptionBinding) {
    // Only the winning claim persists this pin, in its transaction.
    context.run.modelFundingVersion = subscriptionBinding.fundingPin.version
    context.run.modelSubscriptionModel = subscriptionBinding.fundingPin.model
    context.run.modelSubscriptionId = subscriptionBinding.subscriptionId
    context.run.modelSubscriptionEpoch = subscriptionBinding.epoch
    context.run.modelContextWindowTokens = subscriptionBinding.contextWindowTokens ?? null
  }

  // A model on somebody's own computer costs no credits and a personal plan
  // is its owner's: neither is the organisation's spend.
  const organizationPays = subscriptionBinding === null && localLane.kind !== 'local'
  const beforeTerminalization = handoffLocator ? async (tx: Prisma.TransactionClient) => {
    // Both runtime operations use only $queryRaw. Keep the handoff under the same run lock.
    const failed = await failDeepWaterHandoffStart(tx as PrismaClient, {
      ...handoffLocator, runId: handoffLocator.runId,
    })
    if (failed) return
    const lookup = await findDeepWaterHandoffRun(tx as PrismaClient, handoffLocator)
    if (lookup.kind === 'found' && lookup.run.status === 'failed') return
    throw new DeepWaterHandoffInvariantError(handoffLocator.runId)
  } : undefined
  if (organizationPays) {
    // The organisation's models: the agent's tier under its team's residency,
    // resolved once and pinned. A residency with no model starts no call.
    const organisationModel = await admitRunOrganisationModel(deps.prisma, context)
    if (organisationModel.kind === 'unavailable') {
      const reason = organisationModelUnavailableReason(organisationModel)
      await terminalizeUnstartedRun(deps, payload, context, organisationModelUnavailableNotice(reason), {
        ...(beforeTerminalization ? { beforeTerminalization } : {}),
        terminalMessageMetadata: { organisationModelUnavailable: reason },
      })
      return null
    }
  }

  return { localLane, subscriptionBinding, organizationPays }
}

export type AdmittedRunFunding = NonNullable<Awaited<ReturnType<typeof admitRunFunding>>>
