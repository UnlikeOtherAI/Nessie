import { randomUUID } from 'node:crypto'
import type { ModelSubscription } from '@prisma/client'

import { requireSubscriptionAdapter } from './adapters.js'
import { personalSubscriptionAuthority, requireOriginalSubscriptionPointer, requireStore, subscriptionSecretName,
  type SubscriptionCoordinatorDeps } from './subscription-authority.js'
import { retireOriginalSubscriptionCredential } from './subscription-retirement.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES,
  type SubscriptionAccountIdentity, type SubscriptionCredentialBundle } from './types.js'

/** Link/relink publishes a new credential pointer, leaving old retirement handles harmless. */
export const linkSubscription = async (
  deps: SubscriptionCoordinatorDeps,
  input: {
    organizationId: string
    userId: string
    providerKey: string
    bundle: SubscriptionCredentialBundle
    identity?: SubscriptionAccountIdentity
    subscriptionId?: string
  },
): Promise<{ subscription: ModelSubscription; created: boolean }> => {
  const store = requireStore(deps)
  const authority = await personalSubscriptionAuthority(input.organizationId, input.userId)
  const adapter = requireSubscriptionAdapter(input.providerKey)
  const identity = input.identity ?? await adapter.verify(input.bundle)
  await personalSubscriptionAuthority(input.organizationId, input.userId)
  const where = { organizationId: input.organizationId, teamId: authority.scope.teamId,
    userId: authority.scope.principalId }
  const existing = input.subscriptionId
    ? await deps.prisma.modelSubscription.findFirst({ where: { ...where, id: input.subscriptionId } })
    : await deps.prisma.modelSubscription.findUnique({ where: {
      organizationId_teamId_userId_provider_providerAccountId: {
        ...where, provider: adapter.key, providerAccountId: identity.providerAccountId,
      },
    } })
  if (input.subscriptionId && !existing) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
      'That personal subscription is no longer linked.')
  }
  if (existing && (existing.provider !== adapter.key || existing.providerAccountId !== identity.providerAccountId)) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.ACCOUNT_MISMATCH,
      'That credential belongs to a different account than the one linked here.')
  }
  const original = existing ?? await deps.prisma.modelSubscription.create({ data: {
    ...where, accountLabel: identity.accountLabel ?? null, provider: adapter.key,
    providerAccountId: identity.providerAccountId, status: 'disconnected',
  } })
  const prior = await deps.prisma.modelSubscriptionCredential.findUnique({ where: { subscriptionId: original.id } })
  await requireOriginalSubscriptionPointer(deps.prisma, original, prior, false)
  const id = randomUUID()
  const name = subscriptionSecretName(original.id, id)
  let committed = false
  try {
    await store.write({ bundle: input.bundle, name })
    await requireOriginalSubscriptionPointer(deps.prisma, original, prior, false)
    const subscription = await deps.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`nessie:model-subscription:${original.id}`}))`
      await requireOriginalSubscriptionPointer(tx, original, prior, false)
      if (prior) await retireOriginalSubscriptionCredential(tx, original, prior)
      await tx.modelSubscriptionCredential.create({ data: {
        id, subscriptionId: original.id, vaultSecretName: name, vaultReference: `vault://model-subscriptions/${name}`,
        expiresAt: input.bundle.expiresAt === undefined ? null : new Date(input.bundle.expiresAt),
      } })
      const updated = await tx.modelSubscription.updateMany({ where: {
        ...where, id: original.id, credentialEpoch: original.credentialEpoch,
      }, data: {
        accountLabel: identity.accountLabel ?? null, credentialEpoch: { increment: 1 }, healthDetail: null,
        healthReason: 'ok', refreshClaimedAt: null, status: 'active',
      } })
      if (updated.count !== 1) {
        throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING,
          'That personal subscription needs to be reconnected.')
      }
      return tx.modelSubscription.findUniqueOrThrow({ where: { id: original.id } })
    })
    committed = true
    await personalSubscriptionAuthority(input.organizationId, input.userId)
    return { subscription, created: !existing }
  } catch (error) {
    // Only the freshly minted, unpublished name is ours to clean up. Never
    // derive or remove another credential's name after a publication failure.
    if (!committed) {
      try {
        await personalSubscriptionAuthority(input.organizationId, input.userId)
        const published = await deps.prisma.modelSubscriptionCredential.findUnique({
          where: { subscriptionId: original.id },
        })
        if (!published || published.id !== id) await store.remove(name)
      } catch { /* An unavailable original source cannot prove the minted pointer is unpublished. */ }
    }
    throw error
  }
}
