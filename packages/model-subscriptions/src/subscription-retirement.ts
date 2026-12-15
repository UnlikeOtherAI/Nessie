import { isExpectedNoiseError, safeStatusCode } from '@nessie/error-reporting'
import { captureNodeFault } from '@nessie/error-reporting/node'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'
import { subscriptionSecretName, type SubscriptionCoordinatorDeps } from './subscription-store-contract.js'

const nowOf = (deps: SubscriptionCoordinatorDeps): Date => deps.now?.() ?? new Date()

/**
 * Disconnect a link.
 *
 * The tombstone is written in the SAME transaction that removes the pointer,
 * because a cascade that deletes the row without it would strand a live refresh
 * token in the vault that nothing can address any more. The sweep then deletes
 * it idempotently.
 */
export const disconnectSubscription = async (
  deps: SubscriptionCoordinatorDeps,
  input: { subscriptionId: string; organizationId: string; userId?: string },
): Promise<void> => {
  const subscription = await deps.prisma.modelSubscription.findFirst({
    where: {
      id: input.subscriptionId,
      organizationId: input.organizationId,
      ...(input.userId ? { userId: input.userId } : {}),
    },
  })
  if (!subscription) {
    throw new ModelSubscriptionError(
      SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
      'That personal subscription is no longer linked.',
    )
  }
  const name = subscriptionSecretName(subscription.id)
  await deps.prisma.$transaction([
    deps.prisma.modelSubscriptionVaultTombstone.create({
      data: {
        organizationId: subscription.organizationId,
        userId: subscription.userId,
        vaultSecretName: name,
      },
    }),
    // Agents keep their row and lose the pointer (SetNull). The run-time gate
    // then refuses with a named remedy, which is what a person expects to see.
    deps.prisma.modelSubscriptionCredential.deleteMany({
      where: { subscriptionId: subscription.id },
    }),
    deps.prisma.modelSubscription.update({
      data: { healthReason: 'ok', status: 'disconnected' },
      where: { id: subscription.id },
    }),
  ])
  await sweepSubscriptionVaultTombstones(deps, { limit: 10 })
}

/**
 * Delete vault secrets whose pointers are gone. Idempotent by construction: an
 * already-absent secret counts as deleted, so a retry after a partial failure
 * converges instead of erroring forever.
 */
export const sweepSubscriptionVaultTombstones = async (
  deps: SubscriptionCoordinatorDeps,
  options: { limit?: number } = {},
): Promise<{ deleted: number }> => {
  if (!deps.secretStore) return { deleted: 0 }
  const pending = await deps.prisma.modelSubscriptionVaultTombstone.findMany({
    orderBy: { createdAt: 'asc' },
    take: options.limit ?? 50,
    where: { deletedAt: null },
  })
  let deleted = 0
  for (const tombstone of pending) {
    try {
      await deps.secretStore.remove(tombstone.vaultSecretName)
      await deps.prisma.modelSubscriptionVaultTombstone.update({
        data: { deletedAt: nowOf(deps) },
        where: { id: tombstone.id },
      })
      deleted += 1
    } catch (error) {
      const response = error as { status?: unknown; statusCode?: unknown } | null | undefined
      const statusCode = safeStatusCode(response?.statusCode) ?? safeStatusCode(response?.status)
      if (!isExpectedNoiseError(error, { statusCode })) {
        captureNodeFault(new Error('Subscription vault deletion failed'), {
          component: 'model-subscriptions', phase: 'vault_cleanup', faultCode: 'vault_delete_failed', statusCode,
        })
      }
      await deps.prisma.modelSubscriptionVaultTombstone
        .update({
          data: {
            attempts: { increment: 1 },
            lastError: tombstone.lastError?.startsWith('server_codex_retirement:')
              ? 'server_codex_retirement: deletion failed; retry reconciliation.'
              : error instanceof Error ? error.message.slice(0, 500) : 'unknown',
          },
          where: { id: tombstone.id },
        })
        .catch((writeError: unknown) => {
          captureNodeFault(writeError, {
            component: 'model-subscriptions', phase: 'refresh', faultCode: 'tombstone_write_failed',
          })
        })
    }
  }
  return { deleted }
}

/**
 * Every subscription a person may currently select, newest account first.
 * Deactivated members get nothing — the same liveness re-derivation the spend
 * path performs.
 */
