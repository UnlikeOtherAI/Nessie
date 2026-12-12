import type { Prisma } from '@prisma/client'
import { SUBSCRIPTION_PROVIDER_PREFIX } from '@nessie/model-subscriptions'

/**
 * Which lane an agent's model is on: the organisation's models, which an
 * agent chooses by tier (`Agent.modelTier`) and the installation's plan
 * resolves, or a person's own model, which keeps its provider/model pair.
 *
 * A person's own model is any of:
 *
 * - a personal subscription: `modelSubscriptionId` set, or a provider in the
 *   `subscription/` namespace (`looksLikeSubscriptionProviderColumn`);
 * - a model on the person's computer: `localInferenceBindingId` set, or a
 *   provider in the `local/` (Ollama) or `executor/` (a signed-in plan on their
 *   Nessie Computer) namespace.
 *
 * A `/` is illegal in a Ledger service id, so none of these namespaces can be
 * an organisation-paid pair. Everything else — no pair at all included — is
 * the organisation's. The migration `20261110090000_model_tiers_and_residency`
 * applies the same predicate in SQL, and `organisationModelLaneWhere` as a
 * Prisma filter; keep the three together.
 */
export const PERSONAL_MODEL_PROVIDER_PREFIXES = [SUBSCRIPTION_PROVIDER_PREFIX, 'local/', 'executor/'] as const

export type ModelLaneFields = {
  provider: string | null | undefined
  model?: string | null | undefined
  modelSubscriptionId?: string | null | undefined
  localInferenceBindingId?: string | null | undefined
}

/** Whether a provider column names a person's own model. */
export const isPersonalModelProvider = (provider: string | null | undefined): boolean => {
  const trimmed = provider?.trim()
  return Boolean(trimmed) && PERSONAL_MODEL_PROVIDER_PREFIXES.some((prefix) => trimmed!.startsWith(prefix))
}

/** Whether these fields put an agent (or a private choice) on the organisation's models. */
export const isOrganisationModelLane = (fields: ModelLaneFields): boolean =>
  !fields.modelSubscriptionId
  && !fields.localInferenceBindingId
  && !isPersonalModelProvider(fields.provider)

/** `isOrganisationModelLane` as a filter over agent rows, for counting who sits on a level. */
export const organisationModelLaneWhere: Prisma.AgentWhereInput = {
  localInferenceBindingId: null,
  modelSubscriptionId: null,
  OR: [
    { provider: null },
    { AND: PERSONAL_MODEL_PROVIDER_PREFIXES.map((prefix) => ({ NOT: { provider: { startsWith: prefix } } })) },
  ],
}
