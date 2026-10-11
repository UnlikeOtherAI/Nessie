import {
  assertAgentModelFunding,
  type AgentFundingPin,
  ModelSubscriptionError,
  SUBSCRIPTION_ERROR_CODES,
  loadSpendableSubscription,
  looksLikeSubscriptionProviderColumn,
  parseSubscriptionProviderColumn,
  requireSubscriptionAdapter,
  resolveSubscriptionModels,
  resolveSubscriptionCredential,
} from '@nessie/model-subscriptions'
import type { AgentModelReplacement, SubscriptionModelOption } from '@nessie/schemas'
import { isModelPairSelectableAtScope, loadScopeDisabledModelPairs } from '@nessie/team-admin'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Which purse this run spends, decided ONCE at admission.
 *
 * Pinning matters because `resolveStageProviderConfig` runs for every inference
 * call in a run: without a pin, a relink between two loop iterations would
 * silently move the second half of a run onto a different credential — or a
 * different account entirely. The resolved subscription and its credential
 * generation are persisted on the `Run`, so a continuation or restart re-enters
 * the same lane and fails closed when that binding is no longer valid.
 *
 * Spec: docs/plans/2026-09-02-personal-model-subscriptions.md §2.4.
 */
export type RunSubscriptionBinding = {
  fundingPin: AgentFundingPin
  subscriptionId: string
  epoch: number
  providerKey: string
  ownerUserId: string
  contextWindowTokens?: number
}

export type RunSubscriptionResolution =
  | { kind: 'ledger' }
  | { kind: 'subscription'; binding: RunSubscriptionBinding }
  | { kind: 'unavailable'; reason: string; ownerUserId?: string; remedy?: 'models'; replacement?: { binding: AgentModelReplacement; models: SubscriptionModelOption[] } }

/**
 * Resolve the run's lane from the agent's persisted selection.
 *
 * Two properties are deliberate. First, a selection that merely LOOKS like a
 * subscription (a newer replica's adapter, a retired one, a dangling pointer
 * after a disconnect) resolves to `unavailable`, never to Ledger: falling back
 * would move a person's spend onto the organization without anyone agreeing to
 * it. Second, entitlement is re-derived here from the live rows — the agent's
 * owner, that owner's live membership, the subscription's status — because the
 * write-time validator is UX and this is the gate.
 */
export const resolveRunSubscriptionBinding = async (
  deps: ExecutionDependencies,
  context: RunContext,
): Promise<RunSubscriptionResolution> => {
  const organizationId = context.channel.organizationId
  const predecessorId = context.run.continuationOfRunId ?? context.run.restartOfRunId
  if (predecessorId && !context.run.modelSubscriptionId) {
    const parent = await deps.prisma.run.findUnique({ where: { id: predecessorId },
      select: { agentId: true, modelSubscriptionId: true, modelSubscriptionEpoch: true,
        modelFundingVersion: true, modelSubscriptionModel: true, modelContextWindowTokens: true } })
    if (parent?.agentId === context.agent.id && parent.modelSubscriptionId) Object.assign(context.run, {
      modelSubscriptionId: parent.modelSubscriptionId, modelSubscriptionEpoch: parent.modelSubscriptionEpoch,
      modelFundingVersion: parent.modelFundingVersion, modelSubscriptionModel: parent.modelSubscriptionModel,
      modelContextWindowTokens: parent.modelContextWindowTokens,
    })
  }
  if (!context.agent.systemManaged && !looksLikeSubscriptionProviderColumn(context.agent.provider)) {
    return context.run.modelSubscriptionId
      ? { kind: 'unavailable', reason: 'This run’s personal model assignment was replaced or revoked' }
      : { kind: 'ledger' }
  }
  const scopeUserId = context.agent.systemManaged ? context.soleReaderUserId : ''
  const grant = scopeUserId != null ? await deps.prisma.modelSubscriptionAgentGrant.findUnique({
    where: { organizationId_agentId_scopeUserId: { organizationId, agentId: context.agent.id, scopeUserId } },
  }) : null
  // A private Ledger choice is the organisation's spend, so it is honoured only
  // while this run's team still allows it; otherwise the built-in's shared
  // route answers, as it does for somebody who never chose.
  const privateLedgerAllowed = !grant || grant.subscriptionId !== null || isModelPairSelectableAtScope(
    await loadScopeDisabledModelPairs(deps.prisma, organizationId, context.channel.owningTeamId ?? null),
    grant.provider, grant.model,
  )
  if (context.agent.systemManaged && grant && privateLedgerAllowed && !context.run.outcomeModelProvider) {
    context.agent.provider = grant.provider
    context.agent.model = grant.model
    context.agent.modelSubscriptionId = grant.subscriptionId
  }
  const provider = context.agent.provider
  if (!looksLikeSubscriptionProviderColumn(provider)) return context.run.modelSubscriptionId
    ? { kind: 'unavailable', reason: 'This run’s personal model assignment was replaced or revoked' }
    : { kind: 'ledger' }
  const subscriptionId = context.agent.modelSubscriptionId ?? null
  const providerKey = parseSubscriptionProviderColumn(provider)
  if (!grant || !subscriptionId || !providerKey) return {
    kind: 'unavailable', reason: 'This agent’s personal model assignment is no longer available',
  }
  const ownerUserId = grant.supplierUserId
  const fundingPin: AgentFundingPin = { agentId: context.agent.id, version: grant.version,
    privateUserId: context.agent.systemManaged ? scopeUserId ?? null : null,
    provider: provider!, model: context.agent.model ?? '' }
  if (context.run.modelSubscriptionId && (context.run.modelFundingVersion !== grant.version
    || context.run.modelSubscriptionModel !== fundingPin.model)) return {
    kind: 'unavailable', reason: 'This run’s personal model assignment changed. Start a new run',
  }

  try {
    await assertAgentModelFunding(deps.prisma, { organizationId, subscriptionId, ownerUserId, pin: fundingPin })
    const subscription = await loadSpendableSubscription(
      { prisma: deps.prisma, secretStore: deps.subscriptionSecrets ?? null },
      {
        expectedOwnerUserId: ownerUserId,
        organizationId: context.channel.organizationId,
        subscriptionId,
      },
    )
    if (subscription.provider !== providerKey) {
      return {
        kind: 'unavailable',
        reason: 'This agent’s model and personal subscription no longer match',
      }
    }
    if (context.run.modelSubscriptionId && (context.run.modelSubscriptionId !== subscription.id
      || context.run.modelSubscriptionEpoch !== subscription.credentialEpoch)) {
      return { kind: 'unavailable', reason: 'This run’s personal subscription changed. Start a new run after reconnecting' }
    }
    const adapter = requireSubscriptionAdapter(subscription.provider)
    const credential = deps.subscriptionSecrets ? await resolveSubscriptionCredential(
      { prisma: deps.prisma, secretStore: deps.subscriptionSecrets }, {
        subscriptionId, organizationId: context.channel.organizationId, expectedOwnerUserId: ownerUserId,
      }) : null
    const epoch = credential?.epoch ?? subscription.credentialEpoch
    if (context.run.modelSubscriptionEpoch != null && context.run.modelSubscriptionEpoch !== epoch) {
      return { kind: 'unavailable', reason: 'This run’s personal subscription changed. Start a new run after reconnecting' }
    }
    const catalog = await resolveSubscriptionModels({
      prisma: deps.prisma, secretStore: deps.subscriptionSecrets ?? null,
    }, {
      subscriptionId, organizationId: context.channel.organizationId,
      expectedOwnerUserId: ownerUserId, expectedEpoch: epoch,
    })
    const model = catalog.models.find((row) => row.model === context.agent.model)
    if (!model || model.availability === 'unavailable') {
      return { kind: 'unavailable', ownerUserId, remedy: 'models',
        reason: model?.accessReason ?? 'This model is no longer listed for this personal account',
        replacement: context.agent.model ? {
          binding: { schemaVersion: 1, subscriptionId, epoch, ownerUserId,
            provider: context.agent.provider!, model: context.agent.model },
          models: catalog.models.filter((row) => row.availability !== 'unavailable'
            && row.model !== context.agent.model),
        } : undefined,
      }
    }
    const advertisedCapacity = model.contextWindowTokens
    const pinnedCapacity = context.run.modelContextWindowTokens
    const contextWindowTokens = pinnedCapacity && advertisedCapacity
      ? Math.min(pinnedCapacity, advertisedCapacity)
      : pinnedCapacity ?? advertisedCapacity ?? (adapter.key === 'kimi' ? 262_144 : undefined)

    return {
      binding: {
        fundingPin,
        epoch,
        ...(contextWindowTokens ? { contextWindowTokens } : {}),
        ownerUserId,
        providerKey: subscription.provider,
        subscriptionId: subscription.id,
      },
      kind: 'subscription',
    }
  } catch (error) {
    if (error instanceof ModelSubscriptionError) {
      return { kind: 'unavailable', ownerUserId, reason: error.message.replace(/\.$/, ''),
        ...(error.code === SUBSCRIPTION_ERROR_CODES.VERIFY_FAILED ? { remedy: 'models' as const } : {}) }
    }
    throw error
  }
}

/** Persist the pin so continuations and restarts re-enter the same lane. */
export const persistRunSubscriptionBinding = async (
  deps: ExecutionDependencies,
  input: { runId: string; binding: RunSubscriptionBinding },
): Promise<void> => {
  await deps.prisma.run.update({
    data: {
      modelFundingVersion: input.binding.fundingPin.version,
      modelSubscriptionModel: input.binding.fundingPin.model,
      modelSubscriptionEpoch: input.binding.epoch,
      modelSubscriptionId: input.binding.subscriptionId,
      modelContextWindowTokens: input.binding.contextWindowTokens ?? null,
    },
    where: { id: input.runId },
  })
}

/**
 * The member-facing remedy. Deliberately says who can fix it rather than
 * offering a fix nobody reading it can perform: only the owner can relink.
 */
export const subscriptionUnavailableNotice = (input: {
  reason: string
  isOwnerViewing: boolean
  ownerName?: string | null
  remedy?: 'models'
}): string =>
  input.remedy === 'models'
    ? `${input.reason}. ${input.isOwnerViewing
      ? 'Refresh models in Connected accounts or choose another model for this agent.'
      : 'Ask the owner to refresh models or choose another model for this agent.'}`
    : input.isOwnerViewing
    ? `${input.reason}. Reconnect it in Your settings › Connected accounts › AI plans.`
    : `${input.reason}. ${input.ownerName ? `Ask ${input.ownerName}` : 'Ask its owner'} to reconnect it.`
