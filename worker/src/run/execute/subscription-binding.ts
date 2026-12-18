import { Prisma } from '@prisma/client'
import {
  assertAgentModelFunding,
  assertServerSubscriptionProvider,
  type AgentFundingPin,
  type FundingOwnerAuthority,
  ModelSubscriptionError,
  SUBSCRIPTION_ERROR_CODES,
  SUBSCRIPTION_PROVIDER_PREFIX,
  loadSpendableSubscription,
  looksLikeSubscriptionProviderColumn,
  parseSubscriptionProviderColumn,
  requireSubscriptionAdapter,
  resolveSubscriptionModels,
  resolveSubscriptionCredential,
} from '@nessie/model-subscriptions'
import type { AgentModelReplacement, SubscriptionModelOption } from '@nessie/schemas'
import { fundingOwnerAuthority } from './funding-owner-authority.js'
import { applyPrivateBuiltInModelChoice, readRunModelGrant } from './private-builtin-choice.js'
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
  ownerAuthority: FundingOwnerAuthority
  subscriptionId: string
  epoch: number
  providerKey: string
  ownerUserId: string
  contextWindowTokens?: number
}

/** What fixes an unavailable lane; absent means reconnecting the plan. */
export type SubscriptionRemedy = 'models' | 'computer' | 'owner_access'

export type RunSubscriptionResolution =
  | { kind: 'ledger' }
  | { kind: 'subscription'; binding: RunSubscriptionBinding }
  | { kind: 'unavailable'; reason: string; ownerUserId?: string; remedy?: SubscriptionRemedy; replacement?: { binding: AgentModelReplacement; models: SubscriptionModelOption[] } }

// Restarts may carry only the predecessor id. Consult the pin before a
// mutable agent default can select a local device for this run.
export const inheritSubscriptionPin = async (deps: ExecutionDependencies, context: RunContext): Promise<void> => {
  if (context.run.organisationModelPin || context.run.personalInferenceSnapshot
    || context.run.localInferenceBindingId) {
    return
  }
  // A refused restart never reached claim, so its row may have no pin.
  // Follow that same agent's lineage up to the first actual model choice.
  let predecessorId: string | null | undefined = context.run.continuationOfRunId ?? context.run.restartOfRunId
  const visited = new Set([context.run.id])
  while (predecessorId && !context.run.modelSubscriptionId) {
    if (visited.has(predecessorId)) throw new Error('Invalid run restart lineage')
    visited.add(predecessorId)
    const parent = await deps.prisma.run.findUnique({ where: { id: predecessorId, threadId: context.run.threadId },
      select: { agentId: true, modelSubscriptionId: true, modelSubscriptionEpoch: true,
        continuationOfRunId: true, restartOfRunId: true, localInferenceBindingId: true,
        personalInferenceSnapshot: true, organisationModelPin: true,
        modelFundingVersion: true, modelSubscriptionModel: true, modelContextWindowTokens: true } })
    if (!parent || parent.agentId !== context.agent.id || parent.localInferenceBindingId
      || parent.personalInferenceSnapshot || parent.organisationModelPin) return
    if (parent.modelSubscriptionId) Object.assign(context.run, {
      modelSubscriptionId: parent.modelSubscriptionId, modelSubscriptionEpoch: parent.modelSubscriptionEpoch,
      modelFundingVersion: parent.modelFundingVersion, modelSubscriptionModel: parent.modelSubscriptionModel,
      modelContextWindowTokens: parent.modelContextWindowTokens,
    })
    predecessorId = parent.continuationOfRunId ?? parent.restartOfRunId
  }
}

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
  await inheritSubscriptionPin(deps, context)
  const organizationId = context.channel.organizationId
  if (!context.agent.systemManaged && context.agent.visibility === 'team'
    && (context.run.modelSubscriptionId || looksLikeSubscriptionProviderColumn(context.agent.provider))) {
    return { kind: 'unavailable', reason: 'A team agent cannot use a personal subscription' }
  }
  if (!context.agent.systemManaged && !looksLikeSubscriptionProviderColumn(context.agent.provider)) {
    return context.run.modelSubscriptionId
      ? { kind: 'unavailable', reason: 'This run’s personal model assignment was replaced or revoked' }
      : { kind: 'ledger' }
  }
  const scopeUserId = context.agent.systemManaged ? context.soleReaderUserId : ''
  const grant = await readRunModelGrant(deps, context)
  applyPrivateBuiltInModelChoice(context, grant)
  const provider = context.agent.provider
  if (!looksLikeSubscriptionProviderColumn(provider)) return context.run.modelSubscriptionId
    ? { kind: 'unavailable', reason: 'This run’s personal model assignment was replaced or revoked' }
    : { kind: 'ledger' }
  const subscriptionId = context.agent.modelSubscriptionId ?? null
  // Retired selections intentionally have no spendable adapter. Resolve their
  // repair action before the active-adapter parser classifies them as unknown,
  // including when a legacy grant/pointer was already removed.
  try { assertServerSubscriptionProvider(provider!.trim().slice(SUBSCRIPTION_PROVIDER_PREFIX.length)) }
  catch (error) {
    if (!(error instanceof ModelSubscriptionError)) throw error
    return { kind: 'unavailable', reason: error.message.replace(/\.$/, ''), remedy: 'computer' }
  }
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

  const ownerAuthority = fundingOwnerAuthority(deps, context, ownerUserId)
  try {
    await assertAgentModelFunding(deps.prisma, { organizationId, subscriptionId, ownerUserId, pin: fundingPin,
      ownerAuthority })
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
        ownerAuthority,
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
        ...(error.code === SUBSCRIPTION_ERROR_CODES.VERIFY_FAILED ? { remedy: 'models' as const }
          : error.code === SUBSCRIPTION_ERROR_CODES.PROVIDER_RETIRED ? { remedy: 'computer' as const }
          : error.code === SUBSCRIPTION_ERROR_CODES.OWNER_INACTIVE ? { remedy: 'owner_access' as const } : {}) }
    }
    throw error
  }
}

/** The binding's stored facts; its owner proof is live and never persisted. */
export const subscriptionPinFields = (binding: RunSubscriptionBinding) => ({
  fundingPin: binding.fundingPin, epoch: binding.epoch, ownerUserId: binding.ownerUserId,
  providerKey: binding.providerKey, subscriptionId: binding.subscriptionId,
  ...(binding.contextWindowTokens ? { contextWindowTokens: binding.contextWindowTokens } : {}),
})

/** A concurrent first claim picked another funding source. Retry admission
 * with fresh run data, rolling back the stale claim in the same transaction. */
export class RunFundingChanged extends Error {}

/** Persist the pin so continuations and restarts re-enter the same lane. */
export const persistRunSubscriptionBinding = async (
  tx: Prisma.TransactionClient,
  input: { runId: string; binding: RunSubscriptionBinding },
): Promise<void> => {
  const pin = {
    modelFundingVersion: input.binding.fundingPin.version,
    modelSubscriptionModel: input.binding.fundingPin.model,
    modelSubscriptionEpoch: input.binding.epoch,
    modelSubscriptionId: input.binding.subscriptionId,
  }
  // A provider can lower its advertised context limit. Never restore a
  // larger value that an overlapping attempt saw before that change.
  const capacity = input.binding.contextWindowTokens ?? null
  const written = await tx.run.updateMany({
    where: {
      id: input.runId, organisationModelPin: { equals: Prisma.DbNull },
      localInferenceBindingId: null, personalInferenceSnapshot: { equals: Prisma.DbNull },
      OR: [{ modelSubscriptionId: null, modelSubscriptionModel: null, modelSubscriptionEpoch: null,
        modelFundingVersion: null }, { ...pin, OR: [
        { modelContextWindowTokens: null }, ...(capacity ? [{ modelContextWindowTokens: { gte: capacity } }] : []),
      ] }],
    },
    data: { ...pin, modelContextWindowTokens: capacity },
  })
  if (!written.count) throw new RunFundingChanged('Run funding changed during admission.')
}

/**
 * The member-facing remedy. Deliberately says who can fix it rather than
 * offering a fix nobody reading it can perform: only the owner can relink.
 */
export const subscriptionUnavailableNotice = (input: {
  reason: string
  isOwnerViewing: boolean
  ownerName?: string | null
  remedy?: SubscriptionRemedy
}): string =>
  input.remedy === 'owner_access'
    ? input.isOwnerViewing
      ? `${input.reason}. Sign out and back in, then send your message again.`
      : `${input.reason}. Choose your own model for this agent, or ask ${input.ownerName ?? 'its owner'} to send it.`
    : input.remedy === 'computer'
    ? input.isOwnerViewing
      ? `${input.reason}.`
      : 'Ask the connection owner to connect ChatGPT on their computer and choose its model for this agent.'
    : input.remedy === 'models'
    ? `${input.reason}. ${input.isOwnerViewing
      ? 'Refresh models in Connected accounts or choose another model for this agent.'
      : 'Ask the owner to refresh models or choose another model for this agent.'}`
    : input.isOwnerViewing
    ? `${input.reason}. Reconnect it in Your settings › Connected accounts › AI plans.`
    : `${input.reason}. ${input.ownerName ? `Ask ${input.ownerName}` : 'Ask its owner'} to reconnect it.`
