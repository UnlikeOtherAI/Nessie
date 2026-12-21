import type { PrismaClient } from '@prisma/client'
import type { AgentModelOption } from '@nessie/schemas'
import {
  listUserSubscriptions,
  readSubscriptionModels,
  type SubscriptionSecretStore,
  requireSubscriptionAdapter,
  subscriptionProviderKeyToColumn,
} from '@nessie/model-subscriptions'

/**
 * A person's own linked subscriptions as model options. The organisation's
 * models are not listed here: an agent chooses them by tier
 * (`GET /api/v1/inference/tiers`), and no organisation setting filters a
 * person's own plan (docs/standards/personal-model-subscriptions.md).
 */
export const listSubscriptionModelOptions = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string | null | undefined;
    subscriptionSecrets?: SubscriptionSecretStore | null; cachedOnly?: boolean },
): Promise<AgentModelOption[]> => {
  const userId = input.userId
  if (!userId) return []
  const subscriptions = await listUserSubscriptions(
    { prisma, secretStore: null },
    { organizationId: input.organizationId, userId },
  )
  const perProviderCount = new Map<string, number>()
  for (const row of subscriptions) {
    perProviderCount.set(row.provider, (perProviderCount.get(row.provider) ?? 0) + 1)
  }
  const readAccount = async (subscription: (typeof subscriptions)[number]): Promise<AgentModelOption[]> => {
    const options: AgentModelOption[] = []
    const adapter = requireSubscriptionAdapter(subscription.provider)
    // The account label only earns its place when a person actually has two
    // accounts at one provider; otherwise it is noise beside every row.
    const showAccount = (perProviderCount.get(subscription.provider) ?? 0) > 1
    const catalog = await readSubscriptionModels({ prisma, secretStore: input.subscriptionSecrets ?? null }, {
      organizationId: input.organizationId, subscriptionId: subscription.id, expectedOwnerUserId: userId,
      cacheOnly: input.cachedOnly,
    })
    for (const model of catalog.models.filter((row) => row.availability !== 'unavailable')) {
      options.push({
        ...(showAccount && subscription.accountLabel
          ? { accountLabel: subscription.accountLabel }
          : {}),
        ...(model.description ? { description: model.description } : {}),
        displayName: model.displayName,
        ...(model.contextWindowTokens ? { contextWindowTokens: model.contextWindowTokens } : {}),
        ...(model.availability ? { modelAvailability: model.availability } : {}),
        model: model.model,
        modelSubscriptionId: subscription.id,
        provider: subscriptionProviderKeyToColumn(adapter.key),
        providerDisplayName: adapter.displayName,
        source: 'subscription',
      })
    }
    return options
  }
  // Discovery can call the provider. Bound simultaneous account reads and keep
  // the original provider and creation order even when a later account wins.
  const batchSize = 4
  const options: AgentModelOption[] = []
  for (let start = 0; start < subscriptions.length; start += batchSize) {
    const batch = subscriptions.slice(start, start + batchSize)
    options.push(...(await Promise.all(batch.map(readAccount))).flat())
  }
  return options
}

