import {
  failDeepWaterHandoffStart, findDeepWaterHandoffRun, type DeepWaterHandoffRunLocator,
} from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { DeepWaterHandoffInvariantError } from '../deepwater-handoff-guard.js'
import { applyBudgetGate, terminalizeBudgetBlockedRun } from './budget-gate.js'
import { localInferenceUnavailableNotice, persistRunLocalInferenceBinding,
  resolveRunLocalInferenceBinding } from './local-inference-binding.js'
import { persistRunSubscriptionBinding, resolveRunSubscriptionBinding,
  subscriptionUnavailableNotice } from './subscription-binding.js'
import { subscriptionReplacementCard } from './subscription-replacement-card.js'
import { runLocalInferenceScope } from './private-builtin-choice.js'
import { admitOrganisationModelWindow, admitRunOrganisationModel,
  keepPinnedOrganisationLane } from './organisation-model.js'
import { organisationModelUnavailableNotice, organisationModelUnavailableReason } from './organisation-model-unavailable.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** Resolve and pin the existing funding lane before claiming this run. */
export const admitRunFunding = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  handoffLocator: DeepWaterHandoffRunLocator | null,
) => {
  // Which purse this run spends, decided once and pinned. Resolved BEFORE
  // the budget gate because the gate's verdict depends on the answer: an
  // organization cost or token cap exists to protect the organization's
  // spend, and must not block a run the organization is not paying for.
  keepPinnedOrganisationLane(context)
  const localLane = await resolveRunLocalInferenceBinding(deps, context)
  if (localLane.kind === 'unavailable') {
    const localOwnerUserId = runLocalInferenceScope(context).ownerUserId
    await terminalizeBudgetBlockedRun(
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
    await terminalizeBudgetBlockedRun(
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
    await persistRunSubscriptionBinding(deps, {
      binding: subscriptionBinding,
      runId: context.run.id,
    })
    context.run.modelFundingVersion = subscriptionBinding.fundingPin.version
    context.run.modelSubscriptionModel = subscriptionBinding.fundingPin.model
    context.run.modelSubscriptionId = subscriptionBinding.subscriptionId
    context.run.modelSubscriptionEpoch = subscriptionBinding.epoch
    context.run.modelContextWindowTokens = subscriptionBinding.contextWindowTokens ?? null
  }

  // A model on somebody's own computer costs no credits and a personal plan
  // is its owner's: neither is the organisation's spend, at the door or mid-run.
  const organizationPays = subscriptionBinding === null && localLane.kind !== 'local'
  const beforeBlockedRunTerminalization = handoffLocator ? async () => {
    const failed = await failDeepWaterHandoffStart(deps.prisma, { ...handoffLocator, runId: handoffLocator.runId })
    if (failed) return
    const lookup = await findDeepWaterHandoffRun(deps.prisma, handoffLocator)
    if (lookup.kind === 'found' && lookup.run.status === 'failed') return
    throw new DeepWaterHandoffInvariantError(handoffLocator.runId)
  } : undefined
  if (organizationPays) {
    // The organisation's models: the agent's tier under its team's residency,
    // resolved once and pinned. A residency with no model starts no call.
    const organisationModel = await admitRunOrganisationModel(deps.prisma, context)
    if (organisationModel.kind === 'unavailable') {
      const reason = organisationModelUnavailableReason(organisationModel)
      await terminalizeBudgetBlockedRun(deps, payload, context, organisationModelUnavailableNotice(reason), {
        ...(beforeBlockedRunTerminalization ? { beforeBlockedRunTerminalization } : {}),
        terminalMessageMetadata: { organisationModelUnavailable: reason },
      })
      return null
    }
  }
  const budgetGate = await applyBudgetGate(deps, context, payload, {
    organizationPays,
    ...(beforeBlockedRunTerminalization ? { beforeBlockedRunTerminalization } : {}),
  })
  if (budgetGate.blocked) {
    return null
  }
  if (organizationPays) await admitOrganisationModelWindow(deps, payload, context)

  return { localLane, subscriptionBinding, budgetGate, organizationPays }
}

export type AdmittedRunFunding = NonNullable<Awaited<ReturnType<typeof admitRunFunding>>>
