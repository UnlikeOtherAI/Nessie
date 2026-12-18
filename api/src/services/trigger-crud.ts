import { Prisma, type PrismaClient } from '@prisma/client'
import { agentInTeamWhere, workflowInstallationInTeamWhere } from '@nessie/db'
import { isJsonRecord, type HumanAuthorityAdmission } from '@nessie/runtime'
import { InternalEventScopeKindSchema, readSentryWebhookSettings, readRepositorySource, repositoryVerified, type AuthorizedActionContext } from '@nessie/schemas'
import {
  repositoryDestinationLive,
  acquireAgentTodoAgentLock,
  rearmSentryWebhookDeliveries,
  sentryTriggerResumeRefusal,
  buildAgentVisibilityWhere,
  createAgentTrigger,
  createWorkflowTrigger,
  deleteAgentTrigger,
  documentTriggerResumeRefusal,
  endTicketWorkForTrigger,
  getAgentTrigger,
  internalEventOneLiveRefusal,
  internalEventScopePath,
  internalEventTriggerResumeRefusal,
  supportEditorOrigin,
  isInternalEventOneLiveViolation,
  listAgentTriggers,
  ticketTriggerResumeRefusal,
  updateAgentTrigger,
  validateTodoTemplateTriggerConfig,
  visibleTriggerWhere,
  enqueueBoardResearchDispatch,
  lockBoardResearchAgent,
  type AgentTriggerEditor,
  type AgentTriggerScope,
} from '@nessie/team-admin'
import { SUPPORT_TRIAGE } from '@nessie/schemas'
import type { StandingPolicyActor } from '@nessie/executor-manage'
import type {
  AgentTriggerDeliveryRecord,
  AgentTriggerRecord,
  AgentTriggerType,
} from '../contracts/triggers.js'
import {
  mapTriggerDeliveryRecord,
  mapTriggerRecord,
  normalizeNextRunAt,
  SCHEDULER_TRIGGER_TYPES,
  TRIGGER_ADMIN_AUDIENCE,
} from './trigger-shared.js'
import { withoutManualStarts } from './manual-start-visibility.js'
import { prepareTriggerResume, TriggerResumeError } from './trigger-resume-authority.js'
import { triggerDefinitionWhere, triggerOperationWhere, triggerRevisionWhere,
  type TriggerDefinition, type TriggerOperationScope, type TriggerRevision,
  type TriggerWriteOperationScope } from './trigger-operation-scope.js'
export { TriggerResumeError } from './trigger-resume-authority.js'

// Trigger creation is shared with the worker (the assistant's
// `agent_trigger_create` tool); the route keeps importing it from here.
export { createAgentTrigger }
export { deleteAgentTrigger, getAgentTrigger, listAgentTriggers, updateAgentTrigger }
export type { AgentTriggerScope }

import { personalAssistantTriggersOf } from './trigger-index.js'
import { triggerDeliveryHistoryWhere } from './trigger-history.js'
export { listOrganizationTriggers } from './trigger-index.js'

export const listWorkflowInstallationTriggers = async (
  prisma: PrismaClient,
  workflowInstallationId: string,
): Promise<AgentTriggerRecord[]> => {
  const triggers = await prisma.agentTrigger.findMany({
    where: { workflowInstallationId, ...withoutManualStarts },
    orderBy: [{ createdAt: 'asc' }],
  })

  // Deliberately NOT the admin audience: this route gates on
  // `canActorReadWorkflowInstallation` (entitlement to read the installation),
  // not on org ownership, so it is reachable by members who may not hold the
  // webhook intake credential. The key is revealed at creation instead.
  return triggers.map((trigger) => mapTriggerRecord(trigger))
}

export const listScheduledTriggers = async (
  prisma: PrismaClient,
  input: {
    limit: number
    organizationId: string
    /** The selected team: another team's agents' triggers are not listed. */
    teamId: string
    userId: string
  },
): Promise<AgentTriggerRecord[]> => {
  const triggers = await prisma.agentTrigger.findMany({
    where: {
      admittedMailboxId: null,
      AND: [visibleTriggerWhere(input.userId)],
      OR: [
        {
          agent: {
            AND: [agentInTeamWhere(input.teamId), buildAgentVisibilityWhere({
              organizationId: input.organizationId,
              userId: input.userId,
            })],
            organizationId: input.organizationId,
            agentKind: 'shared',
          },
        },
        personalAssistantTriggersOf(input),
        { workflowInstallation: { organizationId: input.organizationId,
          ...workflowInstallationInTeamWhere(input.teamId) } },
      ],
      enabled: true,
      status: 'active',
      type: {
        in: ['scheduled', 'interval'],
      },
      nextRunAt: { not: null },
    },
    orderBy: [{ nextRunAt: 'asc' }, { createdAt: 'asc' }],
    take: input.limit,
  })

  return triggers.map((trigger) => mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE))
}

export { createWorkflowTrigger }

/**
 * Which trigger, in which tenant.
 *
 * `AgentTrigger` has no `organizationId` of its own: its only paths to a tenant
 * are the nullable `agentId` (through `Agent.organizationId`, or a channel the
 * agent is bound into) and the nullable `workflowInstallationId`, with a CHECK
 * guaranteeing exactly one is set. So every by-id read and write takes the
 * organisation and folds it into the `where`, the way the list functions above
 * already do — `schema.prisma`'s own house rule, "every by-id read still
 * filters on organizationId (never a bare findUnique on a caller-supplied id)".
 *
 * Before this, the authorisation predicate (the route's
 * `isTriggerAccessibleToActor`) and the mutation predicate (`findUnique({ id })`)
 * were two different queries against two different `where` clauses, and a
 * second caller — the worker, the PA, a new route — inherited nothing.
 */
export const pauseAgentTrigger = async (
  prisma: PrismaClient,
  scope: TriggerWriteOperationScope,
  actor?: StandingPolicyActor,
  definition?: TriggerDefinition,
): Promise<AgentTriggerRecord | null> => {
  const paused = await prisma.$transaction(async (tx) => {
    const where = triggerOperationWhere(
      scope, withoutManualStarts, ...(definition ? [triggerDefinitionWhere(definition)] : []),
    )
    const source = await tx.agentTrigger.findFirst({ where,
      select: { agentId: true, type: true } })
    if (!source) return null
    if (source.agentId && source.type === 'ticket_changed') {
      await lockBoardResearchAgent(tx, source.agentId)
    }
    // Keep a health diagnosis if it races this click. A read followed by the
    // shared update helper could read `active`, then overwrite a worker's
    // freshly-written `error` with `paused`, losing the only repair reason.
    // These conditional writes make whichever statement observes the health
    // state preserve it while still disabling the schedule.
    const healthy = await tx.agentTrigger.updateMany({
      where: {
        ...where,
        status: { notIn: ['error', 'needs_reauthorization'] },
      },
      data: { enabled: false, status: 'paused' },
    })
    const unhealthy = await tx.agentTrigger.updateMany({
      where: {
        ...where,
        status: { in: ['error', 'needs_reauthorization'] },
      },
      data: { enabled: false },
    })
    if (!healthy.count && !unhealthy.count) return null
    // Pausing advances the launch revision. The successful write holds the row lock,
    // so read the updated row in the same viewer scope without the pre-write revision.
    const trigger = await tx.agentTrigger.findFirst({ where: triggerOperationWhere(scope, withoutManualStarts) })
    // A paused ticket trigger ends the work and the machine access it holds in
    // the same write (docs/standards/ticket-work.md); every other type holds none.
    if (trigger?.type === 'ticket_changed') {
      await endTicketWorkForTrigger(tx, {
        ...(actor ? { actor } : {}), reason: 'trigger_disabled', triggerId: trigger.id,
      })
    }
    return trigger
  })
  return paused ? mapTriggerRecord(paused, TRIGGER_ADMIN_AUDIENCE) : null
}

/**
 * The wakes a resume discards, settled as `skipped`: the deliveries waiting
 * behind a busy conversation and those whose run never started. Left
 * `delivered` with nothing to run, one reads as a wake that acted, which would
 * end a one-time arrival watch (`arrivalWakeSql`). Read before the waiting rows
 * and runs go. `settleStalePendingTriggerDeliveries` settles the same for one
 * waiting row, but never a delivery that has a run. One that any started run
 * took is history and stays as it is.
 */
const skipDiscardedWakes = (tx: Prisma.TransactionClient, triggerId: string): Promise<number> =>
  tx.$executeRaw(Prisma.sql`
    UPDATE agent_trigger_deliveries d
    SET status = 'skipped', next_retry_at = NULL, error_message = 'trigger_paused'
    WHERE d.trigger_id = ${triggerId}::uuid AND d.status IN ('pending', 'delivered')
      AND (EXISTS (SELECT 1 FROM run_thread_pending_messages p
          WHERE p.trigger_id = d.trigger_id AND p.trigger_delivery_id = d.id)
        OR EXISTS (SELECT 1 FROM runs r WHERE r.trigger_id = d.trigger_id AND r.status = 'pending'
          AND (r.trigger_delivery_id = d.id OR r.drained_trigger_delivery_ids @> ARRAY[d.id])))
      AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.trigger_delivery_id = d.id AND r.status <> 'pending')
      AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.drained_trigger_delivery_ids @> ARRAY[d.id]
        AND r.status <> 'pending')`)

/**
 * Resume a paused or repaired trigger from a fresh cadence.
 *
 * Error recovery first proves that the target, agent and saved human are live
 * again. Scheduler types always re-arm from now, then activation, health reset,
 * stale retry suppression and pending-run cancellation commit together. If an
 * ended schedule has no future occurrence it remains stopped until edited.
 */
export const resumeAgentTrigger = async (
  prisma: PrismaClient,
  scope: TriggerWriteOperationScope,
  /** The person resuming it; a document trigger asks whether they can read what it watches. */
  resumer: AgentTriggerEditor | null = null,
  actorContext?: AuthorizedActionContext,
  options: { revision?: TriggerRevision; humanAuthority?: HumanAuthorityAdmission | undefined } = {},
): Promise<AgentTriggerRecord | null> => {
  const existing = await prisma.agentTrigger.findFirst({
    include: {
      agent: { select: { agentKind: true, id: true, name: true, organizationId: true, teamId: true } },
    },
    where: triggerOperationWhere(scope, withoutManualStarts,
      ...(options.revision ? [triggerRevisionWhere(options.revision)] : [])),
  })
  if (!existing) return null
  const repository = readRepositorySource(existing.config)
  if (!repository && existing.managedSourceKey?.startsWith('repository:')) {
    throw new TriggerResumeError('Repair the repository configuration before enabling this trigger.')
  }
  if (repository && (!repositoryVerified(repository) || repository.teamId !== scope.teamId
    || !await repositoryDestinationLive(prisma, repository, existing.agentId, existing.targetChannelId))) {
    throw new TriggerResumeError('Verify the signed delivery and the project ticket before enabling this trigger.')
  }
  const triggerId = existing.id
  const sentry = existing.type === 'webhook' && readSentryWebhookSettings(existing.config) !== null
  if (sentry) {
    if (existing.status === 'needs_reauthorization') {
      throw new TriggerResumeError('Reauthorize this Sentry trigger first.')
    }
    const refusal = await sentryTriggerResumeRefusal(prisma, { ...existing, agentId: existing.agent?.id ?? null,
      organizationId: scope.organizationId, actorContext })
    if (refusal) throw new TriggerResumeError(refusal)
  }

  const needsRearm = SCHEDULER_TRIGGER_TYPES.includes(existing.type as AgentTriggerType)
  // A ticket, document or internal event trigger has no launch identity: its
  // own resume check below resolves its whole stored config instead, so one
  // that stopped on a health failure can be resumed once it is repaired.
  const resolvedOnResume = existing.type === 'ticket_changed' || existing.type === 'document_changed'
    || existing.eventName !== null || sentry
  let verifyGrant: Awaited<ReturnType<typeof prepareTriggerResume>>
  if ((existing.status === 'error' || needsRearm) && !resolvedOnResume) {
    verifyGrant = await prepareTriggerResume(prisma, {
      agent: existing.agent,
      config: existing.config,
      healthReason: existing.healthReason,
      organizationId: scope.organizationId,
      targetChannelId: existing.targetChannelId,
      targetThreadId: existing.targetThreadId,
      type: existing.type as AgentTriggerType,
    }, options.humanAuthority)
  }

  // Every scheduler resume starts from now. Keeping a stale occurrence makes a
  // repaired schedule replay missed intervals immediately and lets an old
  // failed delivery race the newly-active row.
  const configRecord = isJsonRecord(existing.config) ? existing.config : {}
  const rearmed = needsRearm
    ? normalizeNextRunAt({
        config: configRecord,
        type: existing.type as AgentTriggerType,
      })
    : undefined

  const expected = triggerOperationWhere(scope, withoutManualStarts,
    triggerRevisionWhere(existing), { updatedAt: existing.updatedAt })
  if (needsRearm && !rearmed) {
    const current = await prisma.agentTrigger.findFirst({ where: expected })
    return current ? mapTriggerRecord(current, TRIGGER_ADMIN_AUDIENCE) : null
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (existing.type === 'ticket_changed' && existing.agent) await lockBoardResearchAgent(tx, existing.agent.id)
    // An internal event's trigger resolves as a create would, the resumer in
    // the author's place, under its scope's lock: the scope still there, the
    // person still admitted, and no other trigger live on an exclusive scope
    // (docs/standards/internal-events.md). The resumer becomes the person
    // whose standing its recheck asks.
    if (existing.eventName) {
      const refusal = await internalEventTriggerResumeRefusal(tx, existing, resumer)
      if (refusal) throw new TriggerResumeError(refusal)
    }
    // Switching a ticket trigger back on resolves its stored config exactly
    // as a create would: its channel still public and the agent in it, its
    // instructions written, and no other enabled trigger holding its column
    // (checked under the board's lock). A migrated board watcher with no
    // channel or instructions is refused here, not enabled to do nothing.
    if (existing.type === 'ticket_changed') {
      const refusal = await ticketTriggerResumeRefusal(tx, existing)
      if (refusal) throw new TriggerResumeError(refusal)
    }
    // A document trigger's space still readable by the whole channel and the
    // agent, its channel still public with the agent in it
    // (docs/standards/document-triggers.md): an access loss that paused it
    // must be repaired first, not re-armed to pause again.
    if (existing.type === 'document_changed') {
      const refusal = await documentTriggerResumeRefusal(prisma, existing, resumer)
      if (refusal) throw new TriggerResumeError(refusal)
    }
    if (existing.agent && Object.hasOwn(configRecord, 'todoTemplateId')) {
      await acquireAgentTodoAgentLock(tx, existing.agent.id)
      if (!await validateTodoTemplateTriggerConfig(tx, existing.agent.id, configRecord)) {
        throw new TriggerResumeError(
          'Restore or replace this schedule\'s to-do template before resuming.',
        )
      }
    }
    await verifyGrant?.(tx)
    const authorizerOrigin = existing.eventName === SUPPORT_TRIAGE && resumer && existing.agent
      ? await supportEditorOrigin(tx, scope.organizationId, existing.agent.teamId, resumer) : null
    if (existing.eventName === SUPPORT_TRIAGE && !authorizerOrigin) {
      throw new TriggerResumeError('Sign in to resume triage.')
    }
    const claimed = await tx.agentTrigger.updateMany({
      data: {
        enabled: true,
        ...(existing.type === 'ticket_changed' && (!existing.enabled || existing.status !== 'active')
          ? { ticketEventsAfter: new Date() } : {}),
        healthDetail: null,
        healthReason: null,
        ...(repository ? { config: { ...configRecord,
          repositorySource: { ...repository, testing: false } } as Prisma.InputJsonValue } : {}),
        ...(existing.eventName && resumer
          ? { config: { ...configRecord, installedByUserId: resumer.userId,
            ...(authorizerOrigin ? { authorizerOrigin } : {}) } as Prisma.InputJsonValue }
          : {}),
        ...(needsRearm ? { nextRunAt: rearmed } : {}),
        schedulerClaimedAt: null,
        schedulerClaimId: null,
        status: 'active',
      },
      where: expected,
    })
    if (claimed.count === 0) return null
    if (sentry && existing.status === 'error' && existing.healthReason) {
      await rearmSentryWebhookDeliveries(tx, triggerId)
      return tx.agentTrigger.findFirst({ where: triggerOperationWhere(scope, withoutManualStarts) })
    }

    // The repair starts a new cadence. Old retries and trigger kickoffs must
    // not wake after the operator has explicitly resumed from a fresh point.
    await tx.agentTriggerDelivery.updateMany({
      where: { triggerId, status: 'failed' },
      data: { nextRetryAt: null },
    })
    await skipDiscardedWakes(tx, triggerId)
    await tx.task.updateMany({
      where: { run: { triggerId, status: 'pending' } },
      data: { status: 'cancelled' },
    })
    await tx.run.updateMany({
      where: { triggerId, status: 'pending' },
      data: { finishedAt: new Date(), status: 'cancelled' },
    })
    await tx.runThreadPendingMessage.deleteMany({ where: { triggerId } })
    if (configRecord.boardResearch) await enqueueBoardResearchDispatch(tx, {
      organizationId: scope.organizationId, triggerId, causeId: `resume:${existing.healthRevision}:${Date.now()}`,
    })

    return tx.agentTrigger.findFirst({ where: triggerOperationWhere(scope, withoutManualStarts) })
  }).catch(async (error: unknown) => {
    // The one-live index refused the switch-on: a race the check above lost,
    // answered in its words, naming the trigger that holds the scope.
    const scopeKind = InternalEventScopeKindSchema.safeParse(existing.scopeKind)
    if (existing.eventName && existing.scopeRef && scopeKind.success && isInternalEventOneLiveViolation(error)) {
      const refusal = await internalEventOneLiveRefusal(prisma, {
        eventName: existing.eventName, scopeKind: scopeKind.data, scopeRef: existing.scopeRef,
      }, internalEventScopePath(existing.eventName), triggerId)
      throw new TriggerResumeError(`Edit this trigger before resuming it — ${refusal.message}.`)
    }
    throw error
  })
  return updated ? mapTriggerRecord(updated, TRIGGER_ADMIN_AUDIENCE) : null
}

export const listAgentTriggerDeliveries = async (
  prisma: PrismaClient,
  scope: TriggerOperationScope,
  limit: number,
): Promise<AgentTriggerDeliveryRecord[]> => {
  const deliveries = await prisma.agentTriggerDelivery.findMany({
    where: triggerDeliveryHistoryWhere(scope),
    include: {
      run: {
        select: { id: true, status: true },
      },
    },
    orderBy: [{ createdAt: 'desc' }],
    take: limit,
  })

  return deliveries.map(mapTriggerDeliveryRecord)
}
