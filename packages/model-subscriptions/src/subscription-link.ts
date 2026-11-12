import { randomUUID } from 'node:crypto'
import { Prisma, type ModelSubscription } from '@prisma/client'
import { requireSubscriptionAdapter } from './adapters.js'
import { assertSubscriptionOwner } from './subscription-authority.js'
import { epochConflict, nowOf, requireStore, type SubscriptionCoordinatorDeps } from './coordinator-context.js'
import { publishSubscriptionSecret, retireSubscriptionSecret, stageSubscriptionSecret,
  sweepSubscriptionVaultTombstones } from './credential-publication.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES,
  type SubscriptionAccountIdentity, type SubscriptionCredentialBundle } from './types.js'

type LinkInput = {
  organizationId: string; userId: string; providerKey: string; bundle: SubscriptionCredentialBundle
  identity?: SubscriptionAccountIdentity; subscriptionId?: string
}
type LinkResult = { subscription: ModelSubscription; created: boolean }

/** Prepare outside locks; the returned publication can join device-state consumption. */
export const prepareSubscriptionLink = async (
  deps: SubscriptionCoordinatorDeps, input: LinkInput,
): Promise<(tx: Prisma.TransactionClient) => Promise<LinkResult>> => {
  const adapter = requireSubscriptionAdapter(input.providerKey)
  requireStore(deps)
  await assertSubscriptionOwner(deps, input)
  const identity = input.identity ?? await adapter.verify(input.bundle)
  const existing = input.subscriptionId
    ? await deps.prisma.modelSubscription.findFirst({ where: {
      id: input.subscriptionId, organizationId: input.organizationId, userId: input.userId,
    } })
    : await deps.prisma.modelSubscription.findUnique({ where: { organizationId_userId_provider_providerAccountId: {
      organizationId: input.organizationId, userId: input.userId, provider: adapter.key,
      providerAccountId: identity.providerAccountId,
    } } })
  if (input.subscriptionId && !existing) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
    'That personal subscription is no longer linked.')
  if (existing && (existing.provider !== adapter.key || existing.providerAccountId !== identity.providerAccountId)) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.ACCOUNT_MISMATCH,
      'That credential belongs to a different account than the one linked here.')
  }
  const id = existing?.id ?? randomUUID()
  const staged = await stageSubscriptionSecret(deps, { ...input, subscriptionId: id })
  return async tx => {
    // Serializes two first links as well as refresh/relink/disconnect. No vault I/O under this lock.
    const key = JSON.stringify([input.organizationId, input.userId, adapter.key, identity.providerAccountId])
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
    if (existing) await tx.$queryRaw(Prisma.sql`SELECT id FROM model_subscriptions WHERE id = ${id}::uuid FOR UPDATE`)
    await publishSubscriptionSecret(tx, staged, nowOf(deps))
    const data = { accountLabel: identity.accountLabel ?? null, healthDetail: null,
      healthReason: 'ok' as const, status: 'active' as const, refreshClaimedAt: null, refreshClaimId: null }
    let subscription: ModelSubscription
    if (existing) {
      const updated = await tx.modelSubscription.updateMany({ where: {
        id, organizationId: input.organizationId, userId: input.userId, credentialEpoch: existing.credentialEpoch,
      }, data: { ...data, credentialEpoch: { increment: 1 } } })
      if (updated.count !== 1) throw epochConflict()
      subscription = await tx.modelSubscription.findUniqueOrThrow({ where: { id } })
    } else {
      // A concurrent first link must not replace a credential it never observed.
      subscription = await tx.modelSubscription.create({ data: { ...data, id,
        organizationId: input.organizationId, userId: input.userId,
        provider: adapter.key, providerAccountId: identity.providerAccountId } })
    }
    const previous = await tx.modelSubscriptionCredential.findUnique({ where: { subscriptionId: id } })
    const pointer = { vaultSecretName: staged.name, vaultReference: `vault://model-subscriptions/${staged.name}`,
      expiresAt: input.bundle.expiresAt === undefined ? null : new Date(input.bundle.expiresAt) }
    await tx.modelSubscriptionCredential.upsert({ where: { subscriptionId: id },
      create: { subscriptionId: id, ...pointer }, update: pointer })
    if (previous) await retireSubscriptionSecret(tx, input, previous.vaultSecretName)
    return { created: !existing, subscription }
  }
}

export const linkSubscription = async (deps: SubscriptionCoordinatorDeps, input: LinkInput): Promise<LinkResult> =>
  deps.prisma.$transaction(await prepareSubscriptionLink(deps, input))

export const disconnectSubscription = async (
  deps: SubscriptionCoordinatorDeps, input: { subscriptionId: string; organizationId: string; userId?: string },
): Promise<void> => {
  await deps.prisma.$transaction(async tx => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM model_subscriptions WHERE id = ${input.subscriptionId}::uuid FOR UPDATE`)
    const subscription = await tx.modelSubscription.findFirst({ where: {
      id: input.subscriptionId, organizationId: input.organizationId, ...(input.userId ? { userId: input.userId } : {}),
    } })
    if (!subscription) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
      'That personal subscription is no longer linked.')
    const pointer = await tx.modelSubscriptionCredential.findUnique({ where: { subscriptionId: subscription.id } })
    if (pointer) await retireSubscriptionSecret(tx, subscription, pointer.vaultSecretName)
    await tx.modelSubscriptionCredential.deleteMany({ where: { subscriptionId: subscription.id } })
    await tx.modelSubscription.update({ where: { id: subscription.id }, data: {
      status: 'disconnected', healthReason: 'ok', credentialEpoch: { increment: 1 },
      refreshClaimId: null, refreshClaimedAt: null,
    } })
  })
  await sweepSubscriptionVaultTombstones(deps, { limit: 10 })
}
