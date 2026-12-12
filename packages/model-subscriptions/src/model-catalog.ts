import type { Prisma } from '@prisma/client'
import type { SubscriptionModelCatalog, SubscriptionModelOption } from '@nessie/schemas'
import { requireSubscriptionAdapter } from './adapters.js'
import { loadSpendableSubscription, resolveSubscriptionCredential, type SubscriptionCoordinatorDeps } from './coordinator.js'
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
    forceRefresh?: boolean; refreshMetadata?: boolean; expectedEpoch?: number; cacheOnly?: boolean },
): Promise<SubscriptionModelCatalog> => {
  const subscription = await loadSpendableSubscription(deps, input)
  if (input.expectedEpoch !== undefined && subscription.credentialEpoch !== input.expectedEpoch) {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT, 'This subscription changed during the run.')
  }
  const adapter = requireSubscriptionAdapter(subscription.provider)
  if (!deps.secretStore && !input.cacheOnly) {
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
    if (input.cacheOnly) return { models: [], source: 'unavailable', checkedAt: null,
      error: 'No current model metadata is cached for this linked subscription.' }
    if (!deps.secretStore) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.VAULT_UNAVAILABLE,
      'Models cannot be checked without the subscription credential store.')
    const credential = await resolveSubscriptionCredential(deps, input)
    const pointer = await deps.prisma.modelSubscriptionCredential.findUnique({
      where: { subscriptionId: subscription.id },
    })
    if (!pointer) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.CREDENTIAL_MISSING, 'Reconnect this subscription.')
    // OAuth discovery needs the full bundle for code-owned transport headers.
    const bundle = await deps.secretStore.read(pointer.vaultSecretName)
    let models: SubscriptionModelOption[]
    try { models = await adapter.discoverModels(bundle) } catch {
      // Do not persist provider bodies or credential-bearing error text.
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.VERIFY_FAILED,
        `${adapter.displayName} models could not be checked. Refresh models and try again.`)
    }
    const current = await loadSpendableSubscription(deps, input)
    if (current.credentialEpoch !== credential.epoch) {
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT, 'This subscription changed while checking models.')
    }
    if (input.expectedEpoch !== undefined && current.credentialEpoch !== input.expectedEpoch) {
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.EPOCH_CONFLICT, 'This subscription changed during the run.')
    }
    effectiveEpoch = current.credentialEpoch
    catalog = { catalog: { models, source: 'live', checkedAt: new Date(now).toISOString(), error: null },
      expiresAt: now + SUBSCRIPTION_MODEL_CACHE_MS }
    while (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
    cache.set(`${subscription.id}:${current.credentialEpoch}`, catalog)
  }
  type StoredModelRestriction = {
    epoch: number
    model: string
    reason: string
    contextWindowTokens: number | null
    createdAt: string
  }
  const readRestrictions = (value: unknown): StoredModelRestriction[] =>
    Array.isArray(value)
      ? value.filter((entry): entry is StoredModelRestriction =>
        Boolean(entry) && typeof entry === 'object'
        && typeof (entry as Record<string, unknown>).epoch === 'number'
        && typeof (entry as Record<string, unknown>).model === 'string'
        && typeof (entry as Record<string, unknown>).reason === 'string')
      : []

  const latestSub = await deps.prisma.modelSubscription.findUnique({
    where: { id: subscription.id },
    select: { modelRestrictions: true },
  })
  let allRestrictions = readRestrictions(latestSub?.modelRestrictions)
  if (input.forceRefresh) {
    allRestrictions = allRestrictions.filter((row) => row.epoch !== effectiveEpoch)
    await deps.prisma.modelSubscription.update({
      where: { id: subscription.id },
      data: { modelRestrictions: allRestrictions as unknown as Prisma.InputJsonValue },
    })
  }
  const restrictions = allRestrictions.filter((row) => row.epoch === effectiveEpoch)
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
  const subscription = await deps.prisma.modelSubscription.findUnique({ where: { id: input.subscriptionId } })
  if (!subscription || subscription.credentialEpoch !== input.epoch || subscription.status !== 'active') return
  const reason = input.contextWindowTokens
    ? 'This plan permits up to 256K context for this model.'
    : 'The provider refused this model for this account. Refresh models after changing your plan.'
  const existing = Array.isArray(subscription.modelRestrictions)
    ? (subscription.modelRestrictions as Array<{
      epoch: number; model: string; reason: string; contextWindowTokens: number | null; createdAt: string
    }>).filter((entry) => entry && typeof entry === 'object' && typeof entry.epoch === 'number' && typeof entry.model === 'string')
    : []
  const filtered = existing.filter((entry) => !(entry.epoch === input.epoch && entry.model === input.model))
  filtered.push({
    epoch: input.epoch,
    model: input.model,
    reason,
    contextWindowTokens: input.contextWindowTokens ?? null,
    createdAt: new Date().toISOString(),
  })
  await deps.prisma.modelSubscription.update({
    where: { id: input.subscriptionId },
    data: { modelRestrictions: filtered as unknown as Prisma.InputJsonValue },
  })
}
