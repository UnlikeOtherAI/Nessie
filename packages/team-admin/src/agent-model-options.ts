import type { AuthorizedActionContext } from '@nessie/schemas'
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
 * (`GET /api/inference/tiers`), and no organisation setting filters a
 * person's own plan (docs/standards/personal-model-subscriptions.md).
 */
export const listSubscriptionModelOptions = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string | null | undefined;
    sourceActor?: AuthorizedActionContext; subscriptionSecrets?: SubscriptionSecretStore | null; cachedOnly?: boolean },
): Promise<AgentModelOption[]> => {
  if (!input.userId) return []
  const subscriptions = await listUserSubscriptions(
    { prisma, secretStore: null, sourceActor: input.sourceActor },
    { organizationId: input.organizationId, userId: input.userId },
  )
  const perProviderCount = new Map<string, number>()
  for (const row of subscriptions) {
    perProviderCount.set(row.provider, (perProviderCount.get(row.provider) ?? 0) + 1)
  }
  const options: AgentModelOption[] = []
  for (const subscription of subscriptions) {
    const adapter = requireSubscriptionAdapter(subscription.provider)
    // The account label only earns its place when a person actually has two
    // accounts at one provider; otherwise it is noise beside every row.
    const showAccount = (perProviderCount.get(subscription.provider) ?? 0) > 1
    const catalog = await readSubscriptionModels({ prisma, secretStore: input.subscriptionSecrets ?? null,
        sourceActor: input.sourceActor }, {
      organizationId: input.organizationId, subscriptionId: subscription.id, expectedOwnerUserId: input.userId,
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
  }
  return options
}

