import type { Prisma } from '@prisma/client'

/** Persisted technical identity and actual wire/context pins; never Goal ownership or credentials. */
export const runContinuationContextSelect = {
  personalInferenceSnapshot: true,
  goalBudgetRootRunId: true,
  ticketWorkId: true,
  triggerId: true,
  delegationRootRunId: true,
  contextStrategy: true,
  contextPolicyRevision: true,
  outcomeJobId: true,
  outcomeProfileRevisionId: true,
  outcomeModelProvider: true,
  outcomeModel: true,
  organisationModelPin: true,
  modelSubscriptionId: true,
  modelSubscriptionEpoch: true,
  modelFundingVersion: true,
  modelSubscriptionModel: true,
  localInferenceBindingId: true,
  localInferenceBindingRevision: true,
  localInferenceHostEpoch: true,
  localInferenceHostId: true,
  localInferenceModelDigest: true,
  modelContextWindowTokens: true,
} as const satisfies Prisma.RunSelect

type Snapshot = Prisma.RunGetPayload<{ select: typeof runContinuationContextSelect }>

/** One projection for every physical continuation of already admitted work. */
export const inheritRunContextFields = (run: Snapshot, sourceRunId: string) => ({
  ...(run.personalInferenceSnapshot ? { personalInferenceSnapshot: run.personalInferenceSnapshot } : {}),
  ...(run.ticketWorkId ? { ticketWorkId: run.ticketWorkId } : {}),
  ...(run.triggerId ? { triggerId: run.triggerId } : {}),
  goalBudgetRootRunId: run.goalBudgetRootRunId ?? run.delegationRootRunId ?? sourceRunId,
  contextStrategy: run.contextStrategy,
  contextPolicyRevision: run.contextPolicyRevision,
  outcomeJobId: run.outcomeJobId,
  outcomeProfileRevisionId: run.outcomeProfileRevisionId,
  outcomeModelProvider: run.outcomeModelProvider,
  outcomeModel: run.outcomeModel,
  // The organisation model the admitted work resolved to; a continuation never re-resolves it.
  ...(run.organisationModelPin ? { organisationModelPin: run.organisationModelPin } : {}),
  modelSubscriptionId: run.modelSubscriptionId,
  modelSubscriptionEpoch: run.modelSubscriptionEpoch,
  modelFundingVersion: run.modelFundingVersion,
  modelSubscriptionModel: run.modelSubscriptionModel,
  localInferenceBindingId: run.localInferenceBindingId,
  localInferenceBindingRevision: run.localInferenceBindingRevision,
  localInferenceHostEpoch: run.localInferenceHostEpoch,
  localInferenceHostId: run.localInferenceHostId,
  localInferenceModelDigest: run.localInferenceModelDigest,
  modelContextWindowTokens: run.modelContextWindowTokens,
})

/** One live-agent projection for an existing cloud pin, including pre-funding reply adoption. */
export const pinnedRunCloudModelFields = (run: Pick<Snapshot, 'outcomeModelProvider' | 'outcomeModel'>) =>
  run.outcomeModelProvider && run.outcomeModel ? {
    provider: run.outcomeModelProvider, model: run.outcomeModel,
    localInferenceBindingId: null, modelSubscriptionId: null,
  } : {}
