import { updateRepositoryTrigger } from './repository-trigger.js'
import { EXPLICIT_START_DELIVERY } from './manual-trigger-delivery.js'
import { mailRoutingTriggerWhere } from './mail-routing-trigger-access.js'
import { withMailRoutingDestination } from './mail-automation-destination.js'
import { validateSentryWebhookSettings } from './sentry-webhook-settings.js'
import { lockBoardResearchAgent } from './board-research-authority.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { extractTriggerEffectiveUserId, parseIntervalMinutes, parseScheduledCronConfig } from '@nessie/runtime'
import { isInternalEventTriggerConfig, isUntrustedInput, readRepositorySource } from '@nessie/schemas'
import { updateInternalEventTrigger } from './trigger-internal-event-write.js'
import { clearedByNamedThread, followTriggerDestination, withoutUnchangedDestination } from './agent-source-conversation.js'
import { inTransaction, lockLiveAgent } from './agent-source-transaction.js'
import { mergeTriggerConfigPreservingIdentity } from './trigger-config-identity.js'
import { approvesAsCarriedPerson, carriedWorkChanged, stampCarriedAuthority } from './trigger-carried-authority.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import { acquireAgentTodoAgentLock } from './agent-todo-lock.js'
import { ensureWebhookConfig, isJsonRecord, mapTriggerRecord, normalizeNextRunAt, resolveExecutionTarget, TRIGGER_ADMIN_AUDIENCE } from './trigger-core.js'
import { validateTodoTemplateTriggerConfig } from './trigger-create.js'
import { endTicketWorkForTrigger } from './ticket-trigger-teardown.js'
import {
  isOwnPersonalAssistantChannel,
} from './personal-assistant-triggers.js'
import { visibleTriggerWhere } from './trigger-visibility.js'
import { changeTriggerVisibility } from './trigger-visibility-change.js'
import { agentTriggerHolderWhere, agentTriggerScopeWhere, type AgentTriggerScope } from './trigger-access-scope.js'
import { updateDocumentChangedTrigger, updateTicketChangedTrigger } from './trigger-resolved-update.js'
import type {
  AgentTriggerUpdateInput, AgentTriggerUpdateResult, AgentTriggerWriteOptions,
} from './trigger-update-input.js'

export type { AgentTriggerEditor, AgentTriggerUpdateResult, AgentTriggerWriteOptions } from './trigger-update-input.js'

export { agentTriggerHolderWhere, agentTriggerScopeWhere, type AgentTriggerScope }

/** The team of the PA conversation a Personal Assistant trigger posts into. */
const personalAssistantTriggerTeamId = async (
  prisma: PrismaClient,
  organizationId: string,
  trigger: { targetChannelId: string | null; targetThreadId: string | null },
): Promise<string | null> => {
  const thread = !trigger.targetChannelId && trigger.targetThreadId
    ? await prisma.thread.findUnique({ where: { id: trigger.targetThreadId }, select: { channelId: true } })
    : null
  const channelId = trigger.targetChannelId ?? thread?.channelId ?? null
  return channelId ? resolveChannelOwningTeamId(prisma, { channelId, organizationId }) : null
}

/** Why an open event trigger's config may not name a catalogue event. */
export const OPEN_EVENT_STAYS_OPEN =
  'this trigger listens to open events; create another trigger for a catalogue event'

export { getAgentTrigger, getAgentTriggerForHolder, listAgentTriggers, listDoneAgentTriggers } from './trigger-queries.js'
export { issueWebhookSecret, type WebhookSecretIssue } from './trigger-webhook-secret.js'

export const updateAgentTrigger = async (
  prisma: PrismaClient,
  scope: AgentTriggerScope,
  requested: AgentTriggerUpdateInput,
  options: AgentTriggerWriteOptions = {},
): Promise<AgentTriggerUpdateResult | null> => {
  const requestsTarget = requested.targetChannelId !== undefined || requested.targetThreadId !== undefined
  const editableWhere: Prisma.AgentTriggerWhereInput = {
    ...agentTriggerScopeWhere({ organizationId: scope.organizationId, triggerId: scope.triggerId }),
    deliveries: { none: { source: EXPLICIT_START_DELIVERY } },
  }
  const visibilityWhere = scope.viewerUserId === undefined ? [] : [requestsTarget && options.actorContext
    ? { OR: [visibleTriggerWhere(scope.viewerUserId), mailRoutingTriggerWhere] }
    : visibleTriggerWhere(scope.viewerUserId)]
  const existing = await prisma.agentTrigger.findFirst({
    where: { AND: [editableWhere, ...visibilityWhere] },
    select: {
      agent: { select: { agentKind: true, visibility: true } },
      agentId: true, config: true, enabled: true, eventName: true, id: true,
      managedSourceKey: true, reportThreadId: true, scopeRef: true, targetChannelId: true,
      targetThreadId: true, type: true, signingSecret: true, status: true,
    },
  })
  if (!existing) return null
  const input = withoutUnchangedDestination(existing, requested)
  const targetChanged = input.targetChannelId !== undefined || input.targetThreadId !== undefined
  if (isUntrustedInput(input.config) || (isUntrustedInput(existing.config)
    && (input.config !== undefined || input.visibility === 'team'))) {
    throw new TriggerConfigRefusalError([{ path: 'untrustedInput',
      reason: 'Create a new webhook to change untrusted input routing or its visibility.' }])
  }
  if (existing.managedSourceKey?.startsWith('repository:')) {
    return updateRepositoryTrigger(prisma, existing, input, options.actorContext?.tenant.teamId)
  }
  if (existing.managedSourceKey) {
    throw new TriggerConfigRefusalError([{ path: 'config',
      reason: 'Change this trigger through the mailbox or Clients channel that owns it.' }])
  }
  if (existing.type === 'webhook' && input.config && Object.hasOwn(input.config, 'repository')) {
    throw new TriggerConfigRefusalError([{ path: 'repository', reason: 'Connect the repository in a live project conversation.' }])
  }
  if (existing.type === 'webhook' && isJsonRecord(existing.config) && existing.config.sentry
    && (existing.status === 'needs_reauthorization' && (input.enabled !== undefined || input.status !== undefined)
      || existing.status === 'error' && (input.enabled === true || input.status === 'active'))) {
    throw new TriggerConfigRefusalError([{ path: 'enabled',
      reason: 'Use Reauthorize or Resume to repair this Sentry trigger before enabling it.' }])
  }
  // Whose it is, changed over before anything else reads its identity; null when the save leaves that alone.
  const reidentified = await changeTriggerVisibility(prisma, { existing, requested: input.visibility,
    actorContext: options.actorContext, origin: options.launchOrigin })
  if (existing.type === 'ticket_changed') return updateTicketChangedTrigger(prisma, existing, input, options)
  if (existing.type === 'document_changed') {
    return updateDocumentChangedTrigger(prisma, existing, input, options.editor ?? null)
  }
  // A catalogue event's trigger resolves again (docs/standards/internal-events.md);
  // an open one never becomes one — that is another trigger.
  if (existing.eventName) return updateInternalEventTrigger(prisma, existing, input, options.editor ?? null)
  if (existing.type === 'event' && input.config !== undefined && isInternalEventTriggerConfig(input.config)) {
    throw new TriggerConfigRefusalError([{ path: 'event', reason: OPEN_EVENT_STAYS_OPEN }])
  }
  const agentId = existing.agentId
  const sharedMailDestination = targetChanged && existing.agent?.agentKind !== 'personal_assistant'
    && isJsonRecord(existing.config) && isJsonRecord(existing.config['mailboxRouting'])
  const destination = { targetChannelId: input.targetChannelId === undefined
    ? existing.targetChannelId : input.targetChannelId,
  targetThreadId: input.targetThreadId === undefined
    ? input.targetChannelId && input.targetChannelId !== existing.targetChannelId
      ? undefined : existing.targetThreadId : input.targetThreadId }
  const target = sharedMailDestination ? { channelId: existing.targetChannelId, threadId: existing.targetThreadId }
    : agentId
    ? targetChanged
      ? await resolveExecutionTarget(prisma, agentId, destination)
      : { channelId: existing.targetChannelId, threadId: existing.targetThreadId }
    : targetChanged ? null : { channelId: null, threadId: null }
  if (!target || (agentId && (!target.channelId || !target.threadId))) return null
  const identified = reidentified ?? existing.config
  const author = extractTriggerEffectiveUserId(identified)
  // A Personal Assistant trigger stays in its author's own PA conversation, in
  // the team of the conversation it already posts into.
  if (targetChanged && existing.agent?.agentKind === 'personal_assistant' && !(author && target.channelId
    && await isOwnPersonalAssistantChannel(prisma, {
      channelId: target.channelId, organizationId: scope.organizationId, userId: author,
      teamId: await personalAssistantTriggerTeamId(prisma, scope.organizationId, existing) ?? '',
    }))) return null
  const status = input.status ?? (input.enabled === undefined ? undefined : input.enabled ? 'active' : 'paused')
  const config = input.config === undefined
    ? identified
    : mergeTriggerConfigPreservingIdentity(identified, input.config)
  const privatizingWebhook = existing.type === 'webhook' && reidentified !== null && input.visibility === 'private'
  if (privatizingWebhook && existing.signingSecret
    && (!input.webhookSigningSecret || input.webhookSigningSecret === existing.signingSecret)) {
    throw new TriggerConfigRefusalError([{ path: 'webhookSigningSecret',
      reason: 'To make this signed webhook private, supply a new signing secret for its sender.' }])
  }
  const normalizedConfig = existing.type === 'webhook'
    ? ensureWebhookConfig(privatizingWebhook && isJsonRecord(config) ? { ...config, apiKey: undefined } : config)
    : config
  if (existing.type === 'webhook' && Boolean(isJsonRecord(existing.config) && existing.config.sentry)
    !== Boolean(isJsonRecord(normalizedConfig) && normalizedConfig.sentry)) {
    throw new TriggerConfigRefusalError([{ path: 'sentry', reason: 'Create another trigger to change its webhook source.' }])
  }
  if (existing.type === 'webhook' && (input.config !== undefined || input.enabled === true
    || input.status === 'active' || input.webhookSigningSecret !== undefined)) {
    await validateSentryWebhookSettings(prisma, { config: normalizedConfig as Record<string, unknown>,
      actorContext: options.actorContext, signingSecret: input.webhookSigningSecret ?? existing.signingSecret })
  }
  if (existing.type === 'scheduled' && input.config !== undefined && !parseScheduledCronConfig(normalizedConfig)) return null
  if (existing.type === 'interval' && input.config !== undefined && !parseIntervalMinutes(normalizedConfig)) return null
  const shouldPersistConfig = reidentified !== null || input.config !== undefined
  const timingKeys = existing.type === 'interval' ? ['interval_minutes', 'until'] : ['cron', 'timezone', 'until']
  const previousConfig = isJsonRecord(existing.config) ? existing.config : {}
  const configRecord = isJsonRecord(normalizedConfig) ? normalizedConfig : {}
  const recompute = input.nextRunAt === undefined && input.config !== undefined
    && timingKeys.some(key => previousConfig[key] !== configRecord[key])
  const nextRunAt = existing.type === 'scheduled' || existing.type === 'interval' ? input.nextRunAt === undefined ? recompute ? normalizeNextRunAt({ config: isJsonRecord(normalizedConfig) ? normalizedConfig : undefined, type: existing.type }) : undefined : input.nextRunAt === null ? null : normalizeNextRunAt({ config: isJsonRecord(normalizedConfig) ? normalizedConfig : undefined, nextRunAt: input.nextRunAt, type: existing.type }) : input.nextRunAt === undefined ? undefined : input.nextRunAt === null ? null : new Date(input.nextRunAt)
  // A schedule's carried person approves its work again only by changing it themself; anyone else's
  // change to its instructions or destination leaves the old approval, which then no longer holds.
  const work = { config: normalizedConfig, targetChannelId: target.channelId, targetThreadId: target.threadId }
  const restamped = (existing.type === 'scheduled' || existing.type === 'interval')
    && approvesAsCarriedPerson(options.actorContext, author) && carriedWorkChanged({ config: existing.config,
      targetChannelId: existing.targetChannelId, targetThreadId: existing.targetThreadId }, work)
    ? stampCarriedAuthority(configRecord, author, work) : null
  const configToWrite = restamped ?? (shouldPersistConfig ? normalizedConfig : undefined)
  const write = async (tx: Prisma.TransactionClient, destination = target) => {
    if (agentId && !await lockLiveAgent(tx, agentId)) return null
    try {
      const updated = await tx.agentTrigger.update({
        where: {
          id: existing.id,
          ...(privatizingWebhook ? { signingSecret: existing.signingSecret } : {}),
          AND: [
            editableWhere,
            { managedSourceKey: null },
            // Mailbox destination edits already recheck the live grant under both row locks.
            ...(sharedMailDestination ? [mailRoutingTriggerWhere] : scope.viewerUserId === undefined
              ? [] : [visibleTriggerWhere(scope.viewerUserId)]),
            // A stale edit cannot restore a previous owner's launch authority.
            ...(configToWrite === undefined && !sharedMailDestination ? [] : [{
              config: { equals: existing.config === null ? Prisma.JsonNull : existing.config as Prisma.InputJsonValue },
            }]),
          ],
        },
        data: { signingSecret: input.webhookSigningSecret, name: input.name, description: input.description,
          enabled: status === 'paused' ? false : input.enabled, status,
          config: configToWrite as Prisma.InputJsonValue | undefined,
          ...(targetChanged ? { targetChannelId: destination.channelId, targetThreadId: destination.threadId,
            ...clearedByNamedThread(input) } : {}),
          nextRunAt },
      })
      // A real destination edit, or `skipWhenEmpty` turned off, opens a fresh conversation (D1).
      await followTriggerDestination(tx, { triggerId: existing.id, before: existing })
      return updated.reportThreadId === null ? await tx.agentTrigger.findUniqueOrThrow({ where: { id: existing.id } })
        : updated
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError
        && error.code === 'P2025') return null
      throw error
    }
  }
  if (sharedMailDestination && agentId) {
    const updated = await withMailRoutingDestination(prisma, { triggerId: existing.id, agentId,
      organizationId: scope.organizationId, config: existing.config, actorContext: options.actorContext,
      destination }, async (tx, destination) => write(tx, destination))
    return updated ? mapTriggerRecord(updated, TRIGGER_ADMIN_AUDIENCE) : null
  }
  const trigger = Object.hasOwn(configRecord, 'todoTemplateId') && (input.config !== undefined || input.enabled === true)
    ? agentId
      ? await prisma.$transaction(async (tx) => {
          await acquireAgentTodoAgentLock(tx, agentId)
          return await validateTodoTemplateTriggerConfig(tx, agentId, configRecord)
            ? write(tx) : null
        })
      : null
    : await inTransaction(prisma, (tx) => write(tx))
  return trigger ? mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE) : null
}

export const deleteAgentTrigger = async (
  prisma: PrismaClient,
  scope: AgentTriggerScope,
  options: AgentTriggerWriteOptions = {},
): Promise<boolean> => {
  return prisma.$transaction(async (tx) => {
    const trigger = await tx.agentTrigger.findFirst({
      where: agentTriggerScopeWhere(scope),
      select: { id: true, type: true, agentId: true, managedSourceKey: true, config: true },
    })
    if (!trigger) return false
    if (trigger.type === 'ticket_changed' && trigger.agentId) await lockBoardResearchAgent(tx, trigger.agentId)
    if (trigger.agentId && !await lockLiveAgent(tx, trigger.agentId)) return false
    if (trigger.managedSourceKey?.startsWith('repository:') && trigger.type === 'webhook') {
      const source = readRepositorySource(trigger.config)
      if (!source || source.teamId !== scope.teamId) return false
      // Keep delivery history. Revoke intake and free the unique slot for
      // reconnect. The caller has no standing authority on the host.
      const retired = await tx.agentTrigger.updateMany({ where: {
        ...agentTriggerScopeWhere(scope), managedSourceKey: trigger.managedSourceKey,
        scopeProjectId: source.projectId, config: { equals: trigger.config as Prisma.InputJsonValue },
      }, data: { retiredAt: new Date(), enabled: false, status: 'paused', managedSourceKey: null, signingSecret: null } })
      return retired.count === 1
    }
    if (trigger.managedSourceKey) return false
    if (isJsonRecord(trigger.config) && isJsonRecord(trigger.config.mailboxRouting)) {
      const retired = await tx.agentTrigger.updateMany({ where: agentTriggerScopeWhere(scope),
        data: { retiredAt: new Date(), enabled: false, status: 'paused' } })
      if (!retired.count) return false
      await tx.agentTriggerDelivery.updateMany({
        where: { triggerId: trigger.id, nextRetryAt: { not: null } }, data: { nextRetryAt: null },
      })
      return true
    }
    if (trigger.type === 'ticket_changed' && trigger.agentId) {
      const retired = await tx.agentTrigger.updateMany({
        where: agentTriggerScopeWhere(scope),
        data: { retiredAt: new Date(), enabled: false, status: 'paused' },
      })
      if (!retired.count) return false
      await endTicketWorkForTrigger(tx, { actor: options.actor, reason: 'trigger_deleted', triggerId: trigger.id })
      await tx.agentTriggerDelivery.updateMany({
        where: { triggerId: trigger.id, nextRetryAt: { not: null } }, data: { nextRetryAt: null },
      })
      return true
    }
    if (await tx.agentTriggerDelivery.count({ where: { triggerId: trigger.id } })) return false
    await endTicketWorkForTrigger(tx, { actor: options.actor, reason: 'trigger_deleted', triggerId: trigger.id })
    return (await tx.agentTrigger.deleteMany({ where: agentTriggerScopeWhere(scope) })).count > 0
  })
}
export { repositoryDestinationLive } from './repository-trigger.js'
