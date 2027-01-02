import { withTransaction } from '../workflow-transaction.js'
import { isDeepStrictEqual } from 'node:util'
import { privateTriggerOwnerOf, triggerVisibilityOf } from '@nessie/db'
import { manualInvokerIsCurrent } from './manual-trigger-invoker.js'
import { prepareOpenEventPublisher } from '../../control/open-event-publisher.js'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { AGENT_REMINDER_PURPOSE, CLIENTS_REPLY_PURPOSE, CLIENTS_SERVICE_PURPOSE, EMAIL_TRIGGER_REPLY_PURPOSE,
  readSentryWebhookSettings, triggerVisibilityRevision,
  type AuthorizedActionContext } from '@nessie/schemas'
import { resolveRunTriggerDelivery } from '@nessie/team-admin'
import { isOccurrenceThread } from '@nessie/team-admin/agent-source-conversation'
import { Prisma, type PrismaClient } from '@prisma/client'

import { isSettledScheduledOccurrence } from '../../control/scheduled-occurrence.js'
import { lockTriggerFireScope } from '../../control/trigger-fire-commit.js'
import { recordTriggerHealthFailureInTransaction } from '../../control/trigger-health.js'
import { assertTriggerRunAdmission, type TriggerRunAdmission } from '../../control/trigger-run-admission.js'
import { TriggerLaunchOriginError, type TriggerExecutionOrigin } from '../../control/trigger-origin.js'
import { resolveClientsAnswerRecoveryDelivery } from '../../control/clients-question-recovery-proof.js'
import type { RunContext } from './types.js'
import type { RunAdmission } from './queued-run-admission.js'
import { clientsManagedRunAdmitted, isClientsManagedSource } from './clients-managed-admission.js'
import { revalidateCrmWatchRun } from './crm-watch-run-admission.js'

type QueuedTriggerContext = {
  agent: Pick<RunContext['agent'], 'id'>
  channel: Pick<RunContext['channel'], 'id' | 'organizationId'>
  run: Pick<RunContext['run'], 'id' | 'threadId' | 'triggerId' | 'triggerDeliveryId'>
  originalHumanActor?: AuthorizedActionContext
  /** A tool read may refuse a stale delivery but cannot change the rule's health. */
  readOnly?: boolean
}

const isUnattendedTriggerSource = (purpose: string | undefined): boolean => purpose === 'scheduler'
  || purpose === 'webhook' || purpose === 'comms.sync' || purpose === 'mailbox.events'
  || purpose === EMAIL_TRIGGER_REPLY_PURPOSE || purpose === 'crm_record_watch' || Boolean(purpose?.startsWith('event:'))

const matchesExecutionOrigin = (actor: AuthorizedActionContext, agentId: string,
  origin: TriggerExecutionOrigin): boolean => actor.actor.actorType === 'agent'
  && actor.actor.actorId === agentId && actor.tenant.organizationId === origin.organizationId
  && (actor.tenant.teamId ?? actor.actionContext.teamId) === origin.teamId
  && (actor.actionContext.effectiveUserId ?? null) === origin.userId
  && isDeepStrictEqual(actor.actionContext.uoaIdentity, origin.uoaIdentity)
  && isDeepStrictEqual(actor.actionContext.authorizerOrigin, origin.authorizer)
  && !actor.actionContext.billingOrigin

/** Recheck the exact unattended delivery before the run reads its kickoff. */
export const revalidateUnattendedTriggerRunAdmission = async (
  prisma: PrismaClient,
  context: QueuedTriggerContext,
  actorContext: AuthorizedActionContext,
  humanAuthorityAdmission?: HumanAuthorityAdmission,
): Promise<RunAdmission> => {
  const actor = context.originalHumanActor ?? actorContext
  // Its exact occurrence was checked by runTriggerContributorsAreCurrent.
  // The human sponsor is checked by configured authority before work runs.
  if (actor.actionContext.purpose === AGENT_REMINDER_PURPOSE) return 'admitted'
  const manualAgent = actor.actor.actorType === 'agent' && actor.actionContext.purpose === 'manual'
  const managed = isClientsManagedSource(actor.actionContext.purpose)
  const fromTrigger = managed || manualAgent || (actor.actor.actorType === 'agent'
    && isUnattendedTriggerSource(actor.actionContext.purpose))
  if (!context.run.triggerId && !context.run.triggerDeliveryId && !fromTrigger) return 'admitted'

  const scope = { runId: context.run.id, agentId: context.agent.id,
    organizationId: context.channel.organizationId, threadId: context.run.threadId }
  const lineage = context.run.triggerId && context.run.triggerDeliveryId
    ? { triggerId: context.run.triggerId, triggerDeliveryId: context.run.triggerDeliveryId }
    : await resolveRunTriggerDelivery(prisma, scope)
      ?? (actor.actionContext.purpose === CLIENTS_REPLY_PURPOSE
        ? await resolveClientsAnswerRecoveryDelivery(prisma, scope) : null)
  const triggerId = lineage?.triggerId ?? context.run.triggerId
  if (!triggerId) return fromTrigger ? 'cancelled' : 'admitted'

  const trigger = await prisma.agentTrigger.findUnique({ where: { id: triggerId }, select: {
    agent: { select: { agentKind: true, organizationId: true, projectId: true, teamId: true } },
    agentId: true, config: true, crmWatchId: true, enabled: true, eventName: true, id: true,
    guestBookingAllocationId: true, guestBookingKind: true, managedSourceKey: true,
    launchRevision: true, nextRunAt: true, reportThreadId: true, status: true,
    targetChannelId: true, targetThreadId: true, type: true, workflowInstallationId: true,
  } })
  if (!trigger) return 'cancelled'
  const crmWatchRun = trigger.crmWatchId || actor.actionContext.purpose === 'crm_record_watch'
  if (!crmWatchRun && (trigger.workflowInstallationId || (trigger.type === 'event' && trigger.eventName)
    || (trigger.type === 'webhook' && readSentryWebhookSettings(trigger.config))
    || (trigger.type !== 'scheduled' && trigger.type !== 'interval' && trigger.type !== 'webhook'
      && trigger.type !== 'event' && trigger.type !== 'manual'))) {
    return managed || manualAgent ? 'cancelled' : 'admitted'
  }

  const delivery = lineage ? await prisma.agentTriggerDelivery.findFirst({
    where: { id: lineage.triggerDeliveryId, triggerId, status: 'delivered' },
    select: { eventPublisher: true, manualAuthority: true, id: true, source: true, dedupeKey: true,
      launchRevision: true, runThreadId: true,
      payload: true, visibilityRevision: true },
  }) : null
  if (crmWatchRun || delivery?.source === 'crm_record_watch') {
    if (!delivery || !trigger.crmWatchId || delivery.source !== 'crm_record_watch' || !delivery.dedupeKey) {
      return 'cancelled'
    }
    return revalidateCrmWatchRun(prisma, { actor, watchId: trigger.crmWatchId, triggerId, deliveryId: delivery.id,
      launchRevision: delivery.launchRevision, eventKey: delivery.dedupeKey, agentId: context.agent.id,
      organizationId: context.channel.organizationId, channelId: context.channel.id, threadId: context.run.threadId,
    }, humanAuthorityAdmission)
  }
  if (managed || isClientsManagedSource(delivery?.source)) {
    if (!delivery || !trigger.enabled || trigger.status !== 'active' || trigger.type !== 'event'
      || trigger.agentId !== context.agent.id || trigger.agent?.organizationId !== context.channel.organizationId
      || delivery.launchRevision !== trigger.launchRevision
      || (delivery.source === CLIENTS_REPLY_PURPOSE || delivery.source === CLIENTS_SERVICE_PURPOSE)
        && trigger.targetChannelId !== context.channel.id) return 'cancelled'
    // Captured authority omits routing. Bind the queued service selector to the original delivery below.
    const managedActor = actor.actionContext.purpose === CLIENTS_SERVICE_PURPOSE
      ? { ...actor, actionContext: { ...actor.actionContext,
        clientsServiceRequestId: actorContext.actionContext.clientsServiceRequestId } }
      : actor
    if (managedActor.actionContext.purpose === CLIENTS_SERVICE_PURPOSE
      && actorContext.actionContext.purpose !== CLIENTS_SERVICE_PURPOSE) return 'cancelled'
    return await clientsManagedRunAdmitted(prisma, context, managedActor, { ...delivery, trigger }, {
      humanAuthority: humanAuthorityAdmission, assuranceResolver: humanAuthorityAdmission?.assuranceResolver,
    }) ? 'admitted' : 'cancelled'
  }
  // Synthetic manual rules also hold explicit starts for other entry points.
  if (trigger.type === 'manual' && delivery?.source !== 'manual') return manualAgent ? 'cancelled' : 'admitted'
  if (!delivery) return 'cancelled'
  if (delivery.source === 'manual') {
    if (triggerVisibilityOf(trigger) === 'private') {
      return actor.actor.actorType === 'user' && actor.actor.actorId === privateTriggerOwnerOf(trigger)
        && delivery.launchRevision === trigger.launchRevision ? 'admitted' : 'cancelled'
    }
    // The persisted authority origin omits the ambient project. Admission below resolves
    // the live agent's project in its team and locks its binding to this exact room.
    if (!manualAgent
      || !await manualInvokerIsCurrent(prisma, delivery.manualAuthority, {
        agentId: context.agent.id, triggerId, channelId: context.channel.id,
        organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
        authorizerOrigin: actor.actionContext.authorizerOrigin,
      }, humanAuthorityAdmission)) return 'cancelled'
  }
  if (manualAgent && delivery.source !== 'manual') return 'cancelled'
  if (delivery.source === 'connector-recovery') {
    return actor.actor.actorType === 'user' ? 'admitted' : 'cancelled'
  }
  if (!trigger.enabled || (trigger.status !== 'active' && !isSettledScheduledOccurrence(trigger, delivery))
    || delivery.launchRevision !== trigger.launchRevision
    || (delivery.visibilityRevision ?? undefined) !== triggerVisibilityRevision(trigger.config)) return 'cancelled'

  const { agent, agentId, targetChannelId, targetThreadId } = trigger
  if (!agent || !agentId || !targetChannelId || !targetThreadId || agentId !== context.agent.id
    || targetChannelId !== context.channel.id
    // The occurrence's own thread, which a later move does not change (D1).
    || !isOccurrenceThread({ trigger: { targetThreadId }, delivery, run: context.run })) {
    // The trigger may have moved after the receipt was issued. Its new destination stays healthy.
    return 'cancelled'
  }

  const target = { ...trigger, agent, agentId, targetChannelId, targetThreadId }
  let admission: TriggerRunAdmission
  try {
    admission = await assertTriggerRunAdmission(prisma, { ...target, triggerType: target.type },
      humanAuthorityAdmission, { prepareForCommit: true })
  } catch (error) {
    if (!(error instanceof TriggerLaunchOriginError)) throw error
    if (delivery.source === 'manual' || context.readOnly) return 'cancelled'
    return { triggerId, deliveryIds: [delivery.id], settle: tx => failCurrentDelivery(tx, trigger, delivery.id, error) }
  }
  if (!matchesExecutionOrigin(actor, agentId, admission.executionOrigin)) return 'cancelled'
  const publisher = delivery.source?.startsWith('event:')
    ? await prepareOpenEventPublisher(delivery.eventPublisher, humanAuthorityAdmission) : undefined
  const stillCurrent = await withTransaction(prisma, async tx => await lockTriggerFireScope(tx, target, admission, {
    source: delivery.source ?? '', dedupeKey: delivery.dedupeKey ?? undefined, payload: delivery.payload, retry: true,
  }) && (!publisher || await publisher.canCommit(tx)))
  return stillCurrent ? 'admitted' : 'cancelled'
}

/** An old run must not mark an edited or reauthorized trigger unhealthy. */
const failCurrentDelivery = async (tx: Prisma.TransactionClient, trigger: {
  id: string; config: Prisma.JsonValue; targetChannelId: string | null; targetThreadId: string | null;
  status: string; launchRevision: string;
}, deliveryId: string, error: TriggerLaunchOriginError): Promise<void> => {
  const current = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM agent_triggers WHERE id = ${trigger.id}::uuid AND launch_revision = ${trigger.launchRevision}
      AND enabled AND status = ${trigger.status}::"AgentTriggerStatus"
      AND config IS NOT DISTINCT FROM ${JSON.stringify(trigger.config)}::jsonb
      AND target_channel_id IS NOT DISTINCT FROM ${trigger.targetChannelId}::uuid
      AND target_thread_id IS NOT DISTINCT FROM ${trigger.targetThreadId}::uuid`)
  if (!current.length) return
  await recordTriggerHealthFailureInTransaction(tx, { triggerId: trigger.id, error, expectedConfig: trigger.config,
    launchRevision: trigger.launchRevision })
  await tx.agentTriggerDelivery.updateMany({ where: { id: deliveryId, triggerId: trigger.id, status: 'delivered' },
    data: { errorMessage: error.message, nextRetryAt: null, status: 'failed' } })
}
