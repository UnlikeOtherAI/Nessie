import type { ModelSubscriptionHealthReason } from '@prisma/client'
import type { SubscriptionFailureKind } from './types.js'
import { nowOf, type SubscriptionCoordinatorDeps } from './coordinator-context.js'

export type { SubscriptionCoordinatorDeps } from './coordinator-context.js'
export { loadSpendableSubscription, listUserSubscriptions, assertSubscriptionOwner } from './subscription-authority.js'
export { linkSubscription, prepareSubscriptionLink, disconnectSubscription } from './subscription-link.js'
export { subscriptionSecretName, subscriptionTombstoneCount, sweepSubscriptionVaultTombstones,
  stageSubscriptionSecret, publishSubscriptionSecret, retireSubscriptionSecret } from './credential-publication.js'
export { resolveSubscriptionCredential, fenceExpiredSubscriptionRefreshes, REFRESH_CLAIM_LEASE_MS, REFRESH_MARGIN_MS,
  type ResolvedSubscriptionCredential } from './credential-refresh.js'

const HEALTH_BY_FAILURE: Record<SubscriptionFailureKind, ModelSubscriptionHealthReason | null> = {
  auth: 'needs_reauthorization',
  entitlement: 'provider_rejected',
  policy: null,
  quota: 'quota_exhausted',
  rejected: 'provider_rejected',
  transient: null,
  unknown: null,
}

/**
 * Record a provider failure against the credential generation that actually
 * failed.
 *
 * The epoch guard is the point: without it a 401 answered slowly by a token
 * that has since been replaced would mark a freshly relinked subscription as
 * broken. Only `auth` reaches `needs_reauthorization`; a quota window or a
 * content refusal is not a dead grant and must not show a relink button.
 */
export const recordSubscriptionFailure = async (
  deps: SubscriptionCoordinatorDeps,
  input: {
    subscriptionId: string
    epoch: number
    kind: SubscriptionFailureKind
    detail?: string
  },
): Promise<{ transitioned: boolean }> => {
  const reason = HEALTH_BY_FAILURE[input.kind]
  if (!reason) return { transitioned: false }
  const status = reason === 'needs_reauthorization'
    ? 'needs_reauthorization'
    : reason === 'provider_rejected'
      ? 'error'
      : 'active'
  const updated = await deps.prisma.modelSubscription.updateMany({
    data: {
      healthDetail: input.detail ?? null,
      healthReason: reason,
      healthRevision: { increment: 1 },
      status,
    },
    where: {
      credentialEpoch: input.epoch,
      id: input.subscriptionId,
      provider: { not: 'openai_codex' },
      status: 'active',
      NOT: { healthReason: reason },
    },
  })
  return { transitioned: updated.count === 1 }
}

/** Clear health after a run succeeds on this generation. */
export const recordSubscriptionSuccess = async (
  deps: SubscriptionCoordinatorDeps,
  input: { subscriptionId: string; epoch: number },
): Promise<void> => {
  const now = nowOf(deps)
  // Always bump lastUsedAt so a person can see whether a healthy subscription
  // is actually being spent, not just whether it was ever marked broken.
  await deps.prisma.modelSubscription.updateMany({
    data: { lastUsedAt: now },
    where: {
      credentialEpoch: input.epoch,
      id: input.subscriptionId,
      provider: { not: 'openai_codex' },
      status: 'active',
    },
  })
  // Clear any previous health problem only when there is one to clear, so a
  // success does not churn healthRevision.
  await deps.prisma.modelSubscription.updateMany({
    data: { healthDetail: null, healthReason: 'ok' },
    where: {
      credentialEpoch: input.epoch,
      id: input.subscriptionId,
      provider: { not: 'openai_codex' },
      status: 'active',
      NOT: { healthReason: 'ok' },
    },
  })
}
