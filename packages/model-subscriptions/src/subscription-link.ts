import type { ModelSubscription } from '@prisma/client'
import { publishModelSubscriptionCredentialMint, reserveModelSubscriptionCredentialMint } from '@nessie/db'

import { requireSubscriptionAdapter } from './adapters.js'
import { personalSubscriptionAuthority, requireOriginalSubscriptionPointer, requireStore,
  type SubscriptionCoordinatorDeps } from './subscription-authority.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES,
  type SubscriptionAccountIdentity, type SubscriptionCredentialBundle } from './types.js'

/** Journal the original intent before external bytes; publish its pointer and product state together. */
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
  const mint = await reserveModelSubscriptionCredentialMint(deps.prisma, {
    subscriptionId: original.id, expectedEpoch: original.credentialEpoch,
  })
  await requireOriginalSubscriptionPointer(deps.prisma, original, prior, false)
  // An interrupted or late write remains addressable by its durable original
  // journal. Only the fixed metadata eraser can retire it after the DB deadline.
  await store.write({ bundle: input.bundle, name: mint.vaultSecretName })
  await requireOriginalSubscriptionPointer(deps.prisma, original, prior, false)
  const subscription = await deps.prisma.$transaction(async (tx) => {
    await requireOriginalSubscriptionPointer(tx, original, prior, false)
    const published = await publishModelSubscriptionCredentialMint(tx, {
      reservationId: mint.reservationId,
      expiresAt: input.bundle.expiresAt === undefined ? null : new Date(input.bundle.expiresAt),
    })
    const updated = await tx.modelSubscription.updateMany({ where: {
      ...where, id: published.subscriptionId, credentialEpoch: published.credentialEpoch,
    }, data: {
      accountLabel: identity.accountLabel ?? null, healthDetail: null,
      healthReason: 'ok', refreshClaimedAt: null, status: 'active',
    } })
    if (updated.count !== 1) {
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING,
        'That personal subscription needs to be reconnected.')
    }
    return tx.modelSubscription.findUniqueOrThrow({ where: { id: published.subscriptionId } })
  })
  await personalSubscriptionAuthority(input.organizationId, input.userId)
  return { subscription, created: !existing }
}
