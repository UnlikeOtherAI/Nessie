import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { ModelSubscription } from '@prisma/client'
import { requireSubscriptionAdapter } from './adapters.js'
import { loadSpendableSubscription } from './subscription-authority.js'
import { epochConflict, nowOf, requireStore, type SubscriptionCoordinatorDeps } from './coordinator-context.js'
import { publishSubscriptionSecret, retireSubscriptionSecret, stageSubscriptionSecret } from './credential-publication.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES,
  type SubscriptionCredentialBundle, type SubscriptionProviderAdapter } from './types.js'

export const REFRESH_MARGIN_MS = 5 * 60_000
export const REFRESH_CLAIM_LEASE_MS = 120_000
const READER_WAIT_MS = 30_000

export type ResolvedSubscriptionCredential = {
  accessToken: string; extraHeaders?: Record<string, string>; epoch: number; subscriptionId: string
  providerKey: string; baseUrl: string; runtimeProvider: SubscriptionProviderAdapter['transport']['runtimeProvider']
  /** Internal immutable reference, used when discovery needs the full OAuth bundle. */
  vaultSecretName: string
}

const reauthorization = () => new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.REFRESH_INDETERMINATE,
  'This subscription could not be refreshed and needs to be reconnected.')

/** A dead holder may have consumed a one-shot token. Its claim is never stolen for a retry. */
export const fenceExpiredSubscriptionRefreshes = async (
  deps: SubscriptionCoordinatorDeps, limit = 50,
): Promise<void> => {
  const expired = await deps.prisma.modelSubscription.findMany({ where: {
    status: 'active', refreshClaimedAt: { lte: new Date(nowOf(deps).getTime() - REFRESH_CLAIM_LEASE_MS) },
  }, orderBy: { refreshClaimedAt: 'asc' }, take: Math.min(Math.max(limit, 1), 100) })
  for (const row of expired) await fenceRefresh(deps, row, row.refreshClaimId)
}

const fenceRefresh = async (deps: SubscriptionCoordinatorDeps, row: ModelSubscription, claim: string | null) =>
  deps.prisma.$transaction(async tx => {
    const changed = await tx.modelSubscription.updateMany({ where: {
      id: row.id, credentialEpoch: row.credentialEpoch, status: 'active',
      refreshClaimId: claim, refreshClaimedAt: row.refreshClaimedAt,
    }, data: { status: 'needs_reauthorization', healthReason: 'needs_reauthorization', healthDetail: null,
      healthRevision: { increment: 1 }, refreshClaimId: null, refreshClaimedAt: null } })
    if (changed.count !== 1) return
    const pointer = await tx.modelSubscriptionCredential.findUnique({ where: { subscriptionId: row.id } })
    if (pointer) await retireSubscriptionSecret(tx, row, pointer.vaultSecretName)
    await tx.modelSubscriptionCredential.deleteMany({ where: { subscriptionId: row.id } })
  })

const performRefresh = async (deps: SubscriptionCoordinatorDeps, input: {
  adapter: SubscriptionProviderAdapter; bundle: SubscriptionCredentialBundle
  subscription: ModelSubscription; claim: string; name: string
}): Promise<void> => {
  try {
    const next = await input.adapter.refresh!(input.bundle)
    const staged = await stageSubscriptionSecret(deps, { ...input.subscription,
      subscriptionId: input.subscription.id, bundle: next })
    await deps.prisma.$transaction(async tx => {
      const now = nowOf(deps)
      const updated = await tx.modelSubscription.updateMany({ where: {
        id: input.subscription.id, credentialEpoch: input.subscription.credentialEpoch, status: 'active',
        refreshClaimId: input.claim, refreshClaimedAt: { gt: new Date(now.getTime() - REFRESH_CLAIM_LEASE_MS) },
        credential: { vaultSecretName: input.name },
      }, data: { credentialEpoch: { increment: 1 }, refreshClaimId: null, refreshClaimedAt: null } })
      if (updated.count !== 1) throw epochConflict()
      await publishSubscriptionSecret(tx, staged, now)
      const pointer = await tx.modelSubscriptionCredential.updateMany({ where: {
        subscriptionId: input.subscription.id, vaultSecretName: input.name,
      }, data: { vaultSecretName: staged.name, vaultReference: `vault://model-subscriptions/${staged.name}`,
        expiresAt: next.expiresAt === undefined ? null : new Date(next.expiresAt) } })
      if (pointer.count !== 1) throw epochConflict()
      await retireSubscriptionSecret(tx, input.subscription, input.name)
    })
  } catch (error) {
    // Covers rejected/uncertain rotation and successful rotation followed by
    // publication failure. A newer relink/rotation owns a different claim/epoch.
    await fenceRefresh(deps, input.subscription, input.claim)
    if (error instanceof ModelSubscriptionError && error.code === SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT) throw error
    throw reauthorization()
  }
}

/** Readers wait for a published pointer, never read a losing writer's staged token. */
export const resolveSubscriptionCredential = async (
  deps: SubscriptionCoordinatorDeps,
  input: { subscriptionId: string; organizationId: string; expectedOwnerUserId?: string },
): Promise<ResolvedSubscriptionCredential> => {
  const deadline = Date.now() + READER_WAIT_MS
  for (;;) {
    const row = await loadSpendableSubscription(deps, input)
    const store = requireStore(deps)
    const adapter = requireSubscriptionAdapter(row.provider)
    if (row.refreshClaimedAt) {
      if (row.refreshClaimedAt.getTime() <= nowOf(deps).getTime() - REFRESH_CLAIM_LEASE_MS) {
        await fenceRefresh(deps, row, row.refreshClaimId)
        throw reauthorization()
      }
      if (Date.now() >= deadline) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT,
        'This subscription is still refreshing. Try again shortly.')
      await delay(50)
      continue
    }
    const pointer = await deps.prisma.modelSubscriptionCredential.findUnique({ where: { subscriptionId: row.id } })
    if (!pointer) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING,
      'That personal subscription needs to be reconnected.')
    const bundle = await store.read(pointer.vaultSecretName)
    if (adapter.refresh && bundle.refreshToken && bundle.expiresAt !== undefined
      && bundle.expiresAt - nowOf(deps).getTime() <= REFRESH_MARGIN_MS) {
      const claim = randomUUID()
      const claimedAt = nowOf(deps)
      const claimed = await deps.prisma.modelSubscription.updateMany({ where: {
        id: row.id, credentialEpoch: row.credentialEpoch, status: 'active', refreshClaimedAt: null, refreshClaimId: null,
        credential: { vaultSecretName: pointer.vaultSecretName },
      }, data: { refreshClaimId: claim, refreshClaimedAt: claimedAt } })
      if (claimed.count === 1) await performRefresh(deps, { adapter, bundle, name: pointer.vaultSecretName,
        subscription: { ...row, refreshClaimId: claim, refreshClaimedAt: claimedAt }, claim })
      if (Date.now() >= deadline) throw epochConflict()
      continue
    }
    const current = await loadSpendableSubscription(deps, input)
    if (current.credentialEpoch !== row.credentialEpoch || current.refreshClaimedAt) {
      if (Date.now() >= deadline) throw epochConflict()
      continue
    }
    const extraHeaders = adapter.transportHeaders?.(bundle)
    return { accessToken: bundle.accessToken, epoch: row.credentialEpoch, subscriptionId: row.id,
      providerKey: adapter.key, baseUrl: adapter.transport.baseUrl, runtimeProvider: adapter.transport.runtimeProvider,
      vaultSecretName: pointer.vaultSecretName,
      ...(extraHeaders && Object.keys(extraHeaders).length > 0 ? { extraHeaders } : {}) }
  }
}
