import type { SubscriptionModelCatalog, SubscriptionModelOption } from '@nessie/schemas'
import { freshTeamAuthority } from '@nessie/runtime'
import { requireSubscriptionAdapter } from './adapters.js'
import { loadSpendableSubscription, resolveOriginalSubscriptionBundle,
  type SubscriptionCoordinatorDeps } from './coordinator.js'
import { personalSubscriptionAuthority, requireOriginalSubscriptionPointer } from './subscription-authority.js'
import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

export const SUBSCRIPTION_MODEL_CACHE_MS = 5 * 60 * 1000
const CACHE_LIMIT = 200
// A metadata cache, never a credential store or an authorization decision.
const caches = new WeakMap<SubscriptionCoordinatorDeps['prisma'], Map<string, {
  expiresAt: number; catalog: SubscriptionModelCatalog
}>>()

export const resolveSubscriptionModels = async (
  deps: SubscriptionCoordinatorDeps,
  input: { organizationId: string; subscriptionId: string; expectedOwnerUserId: string; 
    forceRefresh?: boolean; refreshMetadata?: boolean; expectedEpoch?: number },
): Promise<SubscriptionModelCatalog> => {
  const subscription = await loadSpendableSubscription(deps, input)
  if (input.expectedEpoch !== undefined && subscription.credentialEpoch !== input.expectedEpoch) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT, 'This subscription changed during the run.')
  }
  const adapter = requireSubscriptionAdapter(subscription.provider)
  if (!deps.secretStore) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.VAULT_UNAVAILABLE,
      'Models cannot be checked without the subscription credential store.')
  }
  const now = deps.now?.().getTime() ?? Date.now()
  let cache = caches.get(deps.prisma)
  if (!cache) { cache = new Map(); caches.set(deps.prisma, cache) }
  let effectiveEpoch = subscription.credentialEpoch
  const key = `${subscription.id}:${effectiveEpoch}`
  if (input.forceRefresh || input.refreshMetadata) cache.delete(key)
  let catalog = cache.get(key)
  if (!catalog || catalog.expiresAt <= now) {
    const original = await resolveOriginalSubscriptionBundle(deps, { ...input,
      expectedEpoch: subscription.credentialEpoch })
    // The same captured bundle supplies OAuth transport headers and model discovery.
    await requireOriginalSubscriptionPointer(deps.prisma, original.subscription, original.credential)
    let models: SubscriptionModelOption[]
    try { models = await adapter.discoverModels(original.bundle) } catch {
      // Do not persist provider bodies or credential-bearing error text.
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.VERIFY_FAILED,
        `${adapter.displayName} models could not be checked. Refresh models and try again.`)
    }
    const current = await requireOriginalSubscriptionPointer(deps.prisma, original.subscription, original.credential)
    if (input.expectedEpoch !== undefined && current.credentialEpoch !== input.expectedEpoch) {
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT, 'This subscription changed during the run.')
    }
    effectiveEpoch = current.credentialEpoch
    catalog = { catalog: { models, source: 'live', checkedAt: new Date(now).toISOString(), error: null },
      expiresAt: now + SUBSCRIPTION_MODEL_CACHE_MS }
    while (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
    cache.set(`${subscription.id}:${current.credentialEpoch}`, catalog)
  }
  if (input.forceRefresh) {
    await deps.prisma.modelSubscriptionModelRestriction.deleteMany({
      where: { subscriptionId: subscription.id, epoch: effectiveEpoch },
    })
  }
  const restrictions = await deps.prisma.modelSubscriptionModelRestriction.findMany({
    where: { subscriptionId: subscription.id, epoch: effectiveEpoch },
  })
  const current = await loadSpendableSubscription(deps, input)
  if (current.credentialEpoch !== effectiveEpoch) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT, 'This subscription changed while checking models.')
  }
  await personalSubscriptionAuthority(subscription.organizationId, subscription.userId)
  return { ...catalog.catalog, models: catalog.catalog.models.map((model) => {
    const restriction = restrictions.find((row) => row.model === model.model)
    return !restriction ? model : { ...model,
      ...(restriction.contextWindowTokens
        ? { contextWindowTokens: restriction.contextWindowTokens }
        : { availability: 'unavailable' as const }),
      accessReason: restriction.reason,
    }
  }) }
}

/** The same service for a picker, account page or assistant; one failure stays one account. */
export const readSubscriptionModels = async (
  deps: SubscriptionCoordinatorDeps,
  input: Parameters<typeof resolveSubscriptionModels>[1],
): Promise<SubscriptionModelCatalog> => {
  try { return await resolveSubscriptionModels(deps, input) } catch {
    return { models: [], source: 'unavailable', checkedAt: null,
      error: 'Models could not be checked. Refresh models or reconnect this account.' }
  }
}

export const recordSubscriptionModelRestriction = async (
  deps: SubscriptionCoordinatorDeps,
  input: { subscriptionId: string; epoch: number; model: string; contextWindowTokens?: number },
): Promise<void> => {
  const currentAuthority = await freshTeamAuthority()
  const authority = await personalSubscriptionAuthority(currentAuthority.scope.organizationId,
    currentAuthority.scope.principalId)
  const subscription = await deps.prisma.modelSubscription.findFirst({ where: {
    id: input.subscriptionId, organizationId: authority.scope.organizationId,
    teamId: authority.scope.teamId, userId: authority.scope.principalId,
  } })
  if (!subscription || subscription.credentialEpoch !== input.epoch || subscription.status !== 'active') return
  const reason = input.contextWindowTokens
    ? 'This plan permits up to 256K context for this model.'
    : 'The provider refused this model for this account. Refresh models after changing your plan.'
  const data = { reason, contextWindowTokens: input.contextWindowTokens ?? null }
  await deps.prisma.modelSubscriptionModelRestriction.upsert({
    where: { subscriptionId_epoch_model: {
      subscriptionId: input.subscriptionId, epoch: input.epoch, model: input.model,
    } },
    create: { ...input, ...data }, update: data,
  })
}
