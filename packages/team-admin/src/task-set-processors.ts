import type { SubscriptionSecretStore } from '@nessie/model-subscriptions'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import type { LedgerIdentityService } from '@nessie/runtime'
import type {
  AuthorizedActionContext, TaskSetProcessor, TaskSetProcessorOption,
} from '@nessie/schemas'
import { AGENT_MODEL_TIER_ERROR_CODES } from '@nessie/schemas'
import { listSubscriptionModelOptions } from './agent-model-options.js'
import { assertAgentModelSelection, AgentModelSelectionError } from './agent-model-selection.js'
import { listAdmittedModelTiers } from './agent-model-tier-admission.js'
import { modelPairKey } from './inference-model-availability.js'
import { isPersonalModelProvider } from './model-lanes.js'
import { ledgerAgentModelCatalogRequestHeaders } from './ledger-agent-model-catalog.js'
import { assertTaskSetActor, TaskSetError } from './task-set-access.js'

export type TaskSetModelDeps = {
  subscriptionSecrets?: SubscriptionSecretStore | null
  prisma: PrismaClient
  modelConfig: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
}

type LocalProcessor = {
  id: string
  modelName: string
  hostId: string
  displayLabel: string
  inferenceResourceId: string | null
  lastSeenAt: Date | null
  pausedAt: Date | null
}

// Read the selected binding and its host together. The viewer must own the
// agent and be custodian of the host in this organisation at the same time.
const localProcessors = async (
  prisma: PrismaClient, organizationId: string, userId: string,
): Promise<TaskSetProcessorOption[]> => {
  const rows = await prisma.$queryRaw<LocalProcessor[]>`
    SELECT b.id, b.model_name AS "modelName", h.id AS "hostId", h.display_label AS "displayLabel",
      h.inference_resource_id AS "inferenceResourceId", h.last_seen_at AS "lastSeenAt", h.paused_at AS "pausedAt"
    FROM agent_local_inference_bindings b
    JOIN agents a ON a.id = b.agent_id AND a.local_inference_binding_id = b.id
      AND a.organization_id = b.organization_id
    JOIN local_inference_hosts h ON h.id = b.host_id AND h.organization_id = b.organization_id
    WHERE b.organization_id = ${organizationId}::uuid AND b.status = 'active'
      AND a.owner_user_id = ${userId}::uuid AND a.deleted_at IS NULL
      AND h.custodian_user_id = ${userId}::uuid AND h.revoked_at IS NULL
    ORDER BY b.created_at ASC
  `
  return rows.map((row) => {
    const reason = row.pausedAt ? 'Local processor paused'
      : !row.lastSeenAt || row.lastSeenAt.getTime() < Date.now() - 60_000 ? 'Waiting for local processor' : null
    return {
      id: `local:${row.id}`, label: `${row.modelName} · ${row.displayLabel}`,
      provider: 'local/ollama', model: row.modelName, localInferenceBindingId: row.id,
      localInferenceHostId: row.hostId,
      ...(row.inferenceResourceId ? { inferenceResourceId: row.inferenceResourceId } : {}),
      source: 'local', resourceLabel: row.displayLabel, available: reason === null,
      reason, setupUrl: '/admin/computers',
    }
  })
}

export const listTaskSetProcessors = async (
  deps: TaskSetModelDeps, actor: AuthorizedActionContext,
): Promise<TaskSetProcessorOption[]> => {
  const { userId } = await assertTaskSetActor(deps.prisma, actor)
  // The organisation's models are the models its team's tiers run on, each
  // offered once however many tiers share it; a person's own plans as named.
  const [local, [offers, subscriptions]] = await Promise.all([
    localProcessors(deps.prisma, actor.tenant.organizationId, userId),
    Promise.allSettled([
      organisationTierModels(deps, actor),
      listSubscriptionModelOptions(deps.prisma, {
        subscriptionSecrets: deps.subscriptionSecrets, organizationId: actor.tenant.organizationId, userId,
      }),
    ]),
  ])
  if (offers.status === 'rejected' && subscriptions.status === 'rejected' && local.length === 0) throw offers.reason
  const organisation: TaskSetProcessorOption[] = offers.status === 'fulfilled'
    ? offers.value.map((offer) => ({
      id: `${offer.provider}:${offer.model}:`,
      label: `${offer.displayName} · ${offer.providerDisplayName}`,
      provider: offer.provider, model: offer.model, source: 'ledger' as const,
      resourceLabel: offer.providerDisplayName, available: true, reason: null, setupUrl: null,
    }))
    : []
  const hosted: TaskSetProcessorOption[] = [...organisation, ...(subscriptions.status === 'fulfilled'
    ? subscriptions.value.map((option) => ({
      id: `${option.provider}:${option.model}:${option.modelSubscriptionId ?? ''}`,
      label: `${option.displayName} · ${option.accountLabel ?? option.providerDisplayName}`,
      provider: option.provider, model: option.model,
      ...(option.modelSubscriptionId ? { modelSubscriptionId: option.modelSubscriptionId } : {}),
      source: 'subscription' as const,
      resourceLabel: option.accountLabel ?? option.providerDisplayName,
      available: true, reason: null, setupUrl: null,
    }))
    : [])]
  return [...local, ...hosted]
}

/** The distinct models the team's tiers run on, in tier order. */
const organisationTierModels = async (deps: TaskSetModelDeps, actor: AuthorizedActionContext) => {
  const offers = await listAdmittedModelTiers(deps.prisma, {
    config: deps.modelConfig, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
    requestHeaders: () => ledgerAgentModelCatalogRequestHeaders({
      actorContext: actor, ledgerIdentity: deps.ledgerIdentity,
    }),
  })
  const seen = new Set<string>()
  return offers.tiers.filter((offer) => {
    const key = modelPairKey(offer.provider, offer.model)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export const resolveTaskSetProcessor = async (
  deps: TaskSetModelDeps, actor: AuthorizedActionContext, processor: TaskSetProcessor,
) => {
  const { userId } = await assertTaskSetActor(deps.prisma, actor)
  if (processor.provider === 'local/ollama') {
    if (!processor.localInferenceBindingId || processor.modelSubscriptionId) {
      throw new TaskSetError('TASK_SET_LOCAL_CONSENT', 'Select a local model already saved on one of your agents.')
    }
    const binding = await deps.prisma.agentLocalInferenceBinding.findFirst({ where: {
      id: processor.localInferenceBindingId, organizationId: actor.tenant.organizationId,
      status: 'active', modelName: processor.model,
    } })
    const agent = binding ? await deps.prisma.agent.findFirst({ where: {
      id: binding.agentId, ownerUserId: userId, deletedAt: null, localInferenceBindingId: binding.id,
    } }) : null
    const host = binding ? await deps.prisma.localInferenceHost.findFirst({ where: {
      id: binding.hostId, custodianUserId: userId, organizationId: actor.tenant.organizationId, revokedAt: null,
    } }) : null
    if (!binding || !agent || !host) {
      throw new TaskSetError('TASK_SET_LOCAL_CONSENT', 'Save this local model on one of your agents in Agent Designer first.', 403)
    }
    return { agentId: agent.id, capacityKey: `local:${host.inferenceResourceId ?? host.id}`, pin: {
      kind: 'local', bindingId: binding.id, hostId: host.id,
      revision: binding.revision, manifestDigest: binding.manifestDigest, numCtx: binding.numCtx,
    } }
  }
  if (processor.localInferenceBindingId) throw new TaskSetError('TASK_SET_PROCESSOR', 'Invalid processor binding.')
  if (!isPersonalModelProvider(processor.provider)) {
    // An organisation model is admitted only while one of the team's tiers runs on it.
    if (processor.modelSubscriptionId || !(await organisationTierModels(deps, actor)).some((offer) =>
      offer.provider === processor.provider && offer.model === processor.model)) {
      throw new AgentModelSelectionError(AGENT_MODEL_TIER_ERROR_CODES.TIER_UNAVAILABLE,
        'That model is not offered to this team. Choose one of the models listed.')
    }
  } else await assertAgentModelSelection(deps.prisma, {
    subscriptionSecrets: deps.subscriptionSecrets,
    ...processor, actingUserId: userId, ownerUserId: userId,
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    config: deps.modelConfig,
    requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
      actorContext: actor, ledgerIdentity: deps.ledgerIdentity,
    }),
  })
  const agent = await deps.prisma.agent.findFirst({ where: {
    organizationId: actor.tenant.organizationId, agentKind: 'personal_assistant', deletedAt: null,
  }, select: { id: true } })
  if (!agent) throw new TaskSetError('TASK_SET_SETUP', 'Open your personal assistant once to finish setup.')
  const subscription = processor.modelSubscriptionId ? await deps.prisma.modelSubscription.findUniqueOrThrow({
    where: { id: processor.modelSubscriptionId }, select: { id: true, credentialEpoch: true, provider: true },
  }) : null
  return {
    agentId: agent.id,
    pin: subscription ? {
      kind: 'subscription', subscriptionId: subscription.id, epoch: subscription.credentialEpoch,
      providerKey: subscription.provider, ownerUserId: userId,
    } : { kind: 'ledger', ...processor },
    capacityKey: processor.modelSubscriptionId ? `subscription:${processor.modelSubscriptionId}`
      : `ledger:${actor.tenant.organizationId}:${processor.provider}`,
  }
}
