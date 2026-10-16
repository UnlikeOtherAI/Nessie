import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import type { AgentModelOption } from '@nessie/schemas'
import type { UoaSessionIdentity } from '@nessie/schemas'
import {
  listUserSubscriptions,
  readSubscriptionModels,
  type SubscriptionSecretStore,
  requireSubscriptionAdapter,
  subscriptionProviderKeyToColumn,
} from '@nessie/model-subscriptions'
import {
  isModelPairSelectableAtScope,
  loadScopeDisabledModelPairs,
} from './inference-model-availability.js'
import { listLedgerAgentModels } from './ledger-agent-model-catalog.js'

/**
 * The model options one person may pick from: the deployment's Ledger
 * catalogue plus their own linked subscriptions.
 *
 * The two sources are resolved INDEPENDENTLY and a failure in one never hides
 * the other. Ledger being unreachable or out of credit must not make a person's
 * own paid subscriptions disappear from the picker — that would take away the
 * one option still able to run.
 *
 * The Ledger arm is additionally filtered by the organisation's own
 * availability decisions (`/admin/models`). A pair an owner
 * switched off must not be offerable, or the switch would be cosmetic — the
 * defect AGENTS.md Rule zero check 3 names. Personal subscriptions are NOT
 * filtered: an organisation owner has no standing over somebody's own consumer
 * plan (docs/standards/personal-model-subscriptions.md).
 *
 * Spec: docs/plans/2026-09-02-personal-model-subscriptions.md §2.3.
 */
export type AgentModelOptionsResult = {
  options: AgentModelOption[]
  /** Set when the Ledger catalogue could not be read; subscriptions still list. */
  ledgerError: { code: string; message: string } | null
}

export const listSubscriptionModelOptions = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string | null | undefined;
    subscriptionSecrets?: SubscriptionSecretStore | null; cachedOnly?: boolean; uoaIdentity?: UoaSessionIdentity;
    allowStoredIdentity?: boolean },
): Promise<AgentModelOption[]> => {
  if (!input.userId) return []
  const subscriptions = await listUserSubscriptions(
    { prisma, secretStore: null },
    { organizationId: input.organizationId, userId: input.userId, uoaIdentity: input.uoaIdentity,
      allowStoredIdentity: input.allowStoredIdentity },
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
    const catalog = await readSubscriptionModels({ prisma, secretStore: input.subscriptionSecrets ?? null }, {
      organizationId: input.organizationId, subscriptionId: subscription.id, expectedOwnerUserId: input.userId,
      cacheOnly: input.cachedOnly, uoaIdentity: input.uoaIdentity, allowStoredIdentity: input.allowStoredIdentity,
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

export const listAgentModelOptionsForUser = async (
  prisma: PrismaClient,
  input: {
    config: Pick<ModelConfig, 'apiKey' | 'baseUrl'>
    ledgerPublicUrl?: string
    organizationId: string
    requestHeaders?: Record<string, string>
    teamId?: string | null
    userId: string | null | undefined
    subscriptionSecrets?: SubscriptionSecretStore | null
    uoaIdentity?: UoaSessionIdentity
    allowStoredIdentity?: boolean
  },
): Promise<AgentModelOptionsResult> => {
  // The availability set is awaited alongside the two catalogues but is NOT
  // one of the independent arms: a read that failed would have to fall open,
  // and falling open here means offering a pair the owner switched off.
  const [[ledger, subscriptions], disabled] = await Promise.all([
    Promise.allSettled([
      listLedgerAgentModels({
        config: input.config,
        ...(input.ledgerPublicUrl ? { ledgerPublicUrl: input.ledgerPublicUrl } : {}),
        ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
      }),
      listSubscriptionModelOptions(prisma, {
        organizationId: input.organizationId,
        userId: input.userId,
        subscriptionSecrets: input.subscriptionSecrets,
        uoaIdentity: input.uoaIdentity,
        allowStoredIdentity: input.allowStoredIdentity,
      }),
    ]),
    loadScopeDisabledModelPairs(prisma, input.organizationId, input.teamId),
  ])

  const ledgerOptions: AgentModelOption[] =
    ledger.status === 'fulfilled'
      ? ledger.value
        .filter((option) => isModelPairSelectableAtScope(disabled, option.provider, option.model))
        .map((option) => ({ ...option, source: 'ledger' as const }))
      : []
  const ledgerError =
    ledger.status === 'rejected'
      ? {
        code:
          typeof (ledger.reason as { code?: unknown })?.code === 'string'
            ? (ledger.reason as { code: string }).code
            : 'LEDGER_MODEL_CATALOG_REQUEST_FAILED',
        message:
          ledger.reason instanceof Error
            ? ledger.reason.message
            : 'The model catalogue could not be read.',
      }
      : null

  // Deliberately unfiltered: an organisation owner may not enable, disable or
  // spend a person's own consumer plan.
  const subscriptionOptions =
    subscriptions.status === 'fulfilled' ? subscriptions.value : []

  return {
    ledgerError,
    options: [...ledgerOptions, ...subscriptionOptions],
  }
}
