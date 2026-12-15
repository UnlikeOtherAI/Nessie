import type { AgentModelTier } from '@nessie/schemas'

import { AgentModelSelectionError } from './agent-model-selection-error.js'
import { AGENT_MODEL_SELECTION_ERROR_CODES } from './agent-model-selection.js'
import { assertNoOrganisationModelPair } from './agent-model-tier-admission.js'
import { isOrganisationModelLane } from './model-lanes.js'

/**
 * The model columns an agent update writes, from the stored row and the patch.
 *
 * - `{ modelTier }` and no pair puts the agent on the organisation's models:
 *   the pair, the subscription and the local binding are all cleared.
 * - A person's own pair is written as before; the stored tier is kept, unused.
 * - A row the predicate places on the organisation's models never keeps a
 *   pair — the stale pair an old replica wrote is nulled on its next write.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export type AgentModelColumns = {
  localInferenceBindingId: string | null
  model: string | null
  modelSubscriptionId: string | null
  modelTier: AgentModelTier
  provider: string | null
}

export type AgentModelPatch = {
  model?: string
  modelSubscriptionId?: string | null
  modelTier?: AgentModelTier
  provider?: string
}

export type AgentModelWrite = {
  /** Anything that decides who pays changed, so the funding version and grants move. */
  fundingChanged: boolean
  next: AgentModelColumns
  /** The agent leaves a model on somebody's computer: its outstanding bindings end. */
  endsLocalBinding: boolean
}

/** Whether a patch names a pair as well as a tier: never both. */
export const assertSingleModelChoice = (patch: AgentModelPatch): void => {
  if (patch.modelTier !== undefined && (patch.provider !== undefined || patch.model !== undefined)) {
    throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.CONFLICT,
      'Choose either a level or one of your own models, not both.')
  }
}

export const planAgentModelWrite = (input: {
  existing: AgentModelColumns
  localBinding: { id: string; modelName: string; provider: string } | null
  patch: AgentModelPatch
  /** An authorized editor explicitly removed a computer assignment. */
  detach?: boolean
  /** The owner changes on an agent on somebody's personal subscription. */
  transfersOwnership: boolean
}): AgentModelWrite => {
  const { existing, localBinding, patch } = input
  assertSingleModelChoice(patch)
  if (patch.provider !== undefined || patch.model !== undefined) assertNoOrganisationModelPair(patch)

  let next: AgentModelColumns
  if (localBinding) {
    next = { ...existing, localInferenceBindingId: localBinding.id, model: localBinding.modelName,
      modelSubscriptionId: null, provider: localBinding.provider }
  } else if (patch.modelTier !== undefined) {
    next = { localInferenceBindingId: null, model: null, modelSubscriptionId: null, modelTier: patch.modelTier,
      provider: null }
  } else if (input.detach) {
    // Keep the unbound local lane. No request may fall through to a paid tier after removal.
    next = { ...existing, localInferenceBindingId: null, model: null, modelSubscriptionId: null,
      provider: 'local/ollama' }
  } else if (input.transfersOwnership) {
    next = { ...existing, model: null, modelSubscriptionId: null, provider: null }
  } else {
    next = {
      ...existing,
      model: patch.model ?? existing.model,
      modelSubscriptionId: patch.modelSubscriptionId === undefined
        ? existing.modelSubscriptionId : patch.modelSubscriptionId,
      provider: patch.provider ?? existing.provider,
    }
  }
  if (isOrganisationModelLane(next)) next = { ...next, model: null, provider: null }

  const fundingChanged = next.provider !== existing.provider
    || next.model !== existing.model
    || next.modelSubscriptionId !== existing.modelSubscriptionId
    || next.localInferenceBindingId !== existing.localInferenceBindingId
    || next.modelTier !== existing.modelTier
  return {
    endsLocalBinding: existing.localInferenceBindingId !== null && next.localInferenceBindingId === null,
    fundingChanged,
    next,
  }
}

/** A write that must name its model, as the Agent Store install does: a tier, or a whole pair of one's own. */
export const assertExactlyOneModelChoice = (choice: AgentModelPatch): void => {
  assertSingleModelChoice(choice)
  if (choice.modelTier === undefined
    ? choice.provider === undefined || choice.model === undefined
    : Boolean(choice.modelSubscriptionId)) {
    throw new AgentModelSelectionError(AGENT_MODEL_SELECTION_ERROR_CODES.CONFLICT,
      'Choose a level, or one of your own models.')
  }
}
