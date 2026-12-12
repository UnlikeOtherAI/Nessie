import type { WorkerModelSnapshot } from '@nessie/schemas'

import type { RunLocalInferenceBinding } from './local-inference-binding.js'
import type { RunSubscriptionBinding } from './subscription-binding.js'
import type { RunContext } from './types.js'

/**
 * The model binding every call of a run is admitted under, recorded on the run
 * context. A task worker inherits its parent's exactly: a difference in any
 * admitted setting is refused, never routed somewhere else.
 */
export const admitRunModelSnapshot = (
  context: RunContext,
  input: {
    /** The deployment route a cloud run takes; null on the local and subscription lanes. */
    cloudRoute: { model: string; provider: string } | null
    local: { binding: RunLocalInferenceBinding } | null
    subscription: RunSubscriptionBinding | null
    /** The deployment's configured temperature; a local model keeps its own. */
    temperature: number | null
  },
): WorkerModelSnapshot => {
  const { cloudRoute, local, subscription } = input
  const workerModelSnapshot: WorkerModelSnapshot = {
    version: 1, effort: context.agent.effort,
    temperature: local ? null : input.temperature,
    provider: local ? local.binding.personalInference ? 'executor/chatgpt' : 'local/ollama'
      : subscription?.fundingPin.provider ?? cloudRoute!.provider,
    model: local?.binding.modelName ?? subscription?.fundingPin.model ?? cloudRoute!.model,
    lane: local ? 'local' : subscription ? 'subscription' : 'cloud',
    // What the organisation lane's tier resolved to (`admitRunOrganisationModel`).
    ...(!local && !subscription && context.organisationModel ? { organisationModel: context.organisationModel } : {}),
    contextStrategy: (context.run as { contextStrategy?: WorkerModelSnapshot['contextStrategy'] }).contextStrategy ?? 'standard',
    contextPolicyRevision: (context.run as { contextPolicyRevision?: string | null }).contextPolicyRevision ?? null,
    ...(subscription ? {
      subscriptionId: subscription.subscriptionId, subscriptionEpoch: subscription.epoch,
      fundingVersion: subscription.fundingPin.version,
    } : {}),
    ...(local ? {
      ...(local.binding.personalInference ? { personalInference: local.binding.personalInference } : {}),
      localBindingId: local.binding.bindingId, localBindingRevision: local.binding.revision,
      localHostEpoch: local.binding.hostEpoch, localManifestDigest: local.binding.manifestDigest,
      localHostId: local.binding.hostId, localContextWindowTokens: local.binding.numCtx,
    } : {}),
  }
  const inherited = (context as RunContext & {
    workerAssignment?: { model: WorkerModelSnapshot }
  }).workerAssignment?.model
  if (inherited) {
    workerModelSnapshot.temperature = inherited.temperature
    workerModelSnapshot.contextStrategy = inherited.contextStrategy
    workerModelSnapshot.contextPolicyRevision = inherited.contextPolicyRevision
    if (JSON.stringify(workerModelSnapshot) !== JSON.stringify(inherited)) {
      // Object order is not authority; compare all admitted settings explicitly.
      for (const key of Object.keys(inherited) as Array<keyof WorkerModelSnapshot>) {
        if (JSON.stringify(workerModelSnapshot[key]) !== JSON.stringify(inherited[key])) {
          throw new Error(`Worker model binding changed: ${key}. No alternate route is allowed.`)
        }
      }
    }
  }
  if (!local && workerModelSnapshot.temperature === null) {
    throw new Error('The admitted non-local route has no resolved temperature; settings cannot be substituted.')
  }
  Object.assign(context, { workerModelSnapshot })
  return workerModelSnapshot
}
