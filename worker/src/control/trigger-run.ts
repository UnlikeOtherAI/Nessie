import { isSupersededCronClaim } from './scheduled-occurrence.js'
import { deliverWeeklyProjection } from './weekly-projection.js'
import { triggerDeliveryDedupeWhere, StaleTriggerLaunchError } from '@nessie/db'
import { admitOpenEventDelivery, type OpenEventPublisher } from './open-event-publisher.js'
import { upsertDelivery } from './trigger-launch-delivery.js'
import { deliverScheduledMessage, readScheduledMessage } from './scheduled-message.js'
import { readScheduledTaskDisclosure, stampScheduledTaskKickoff } from './scheduled-task-disclosure.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  prepareScheduledAgentTodoTrigger,
} from '@nessie/team-admin'
import {
  buildTriggerPrompt, QueueRetryAfterError, type HumanAuthorityAdmission,
  insertMessageBasis,
  isJsonRecord,
} from '@nessie/runtime'
import {
  EMAIL_TRIGGER_REPLY_PURPOSE, triggerVisibilityRevision,
  type AgentTriggerType,
  type TriggerFireSkipReason,
} from '@nessie/schemas'
import { buildAgentActorContext as buildActorContext, startAgentRun } from './agent-run-start.js'
import { claimThreadRunOrPend } from '../run/thread-serialization.js'
import { recordDeliveryFailure } from './trigger-delivery-retry.js'
import { recordTriggerHealthFailureInTransaction } from './trigger-health.js'
import {
  TriggerLaunchOriginError,
} from './trigger-origin.js'
import {
  assertTriggerRunAdmission,
  isAgentChannelAdmissionError,
  type TriggerRunAdmissionInput,
} from './trigger-run-admission.js'
import { EMAIL_RECEIVED_EVENT_TYPE } from './comms-arrival-triggers.js'
import { resolveEmailArrivalRunOwner } from './comms-arrival-access.js'
import { appendEmailArrivalReceipt } from './comms-arrival-prompt.js'
import type { EmailArrivalReadDeps } from './email-trigger-arrival-matching.js'
import { lockTriggerFireCommit } from './trigger-fire-commit.js'
import { lockSentryDeliveryLease } from './sentry-delivery-lease.js'

// Shared "fire a run from a trigger" primitives used by both the scheduler sweep
// and event dispatch. Kept separate from the scheduling/claim logic so the two
// callers depend on the run-queueing seam, not on each other. The workflow-
// installation variant lives in workflow-trigger-run.ts and reuses the shared
// helpers below (exported for it).

// sp-webhook: a retry attempt (driven by the delivery-retry poller) reuses an
// existing `failed` delivery row instead of creating a new one, so the
// (trigger_id, dedupe_key) uniqueness holds and backoff state accumulates.
export type RetryContext = {
  reuseDeliveryId?: string
  retryLeaseUntil?: Date
  retryCount?: number
  settledSchedulerRetry?: boolean
}

/**
 * Told when this fire is refused by the gate below rather than executed.
 *
 * Recheck-then-skip is the correct behaviour and stays: the queue is
 * at-least-once, and a trigger can be paused, unbound or deleted between a
 * caller's acknowledgement and the claim. What is not correct is being *silent*
 * about it, for the one caller that was handed a handle on this fire — the
 * webhook receiver's 202 promises its `dedupeKey` is the key
 * `GET /api/v1/workflows/triggers/:id/deliveries` reports, and a skip that writes no row
 * leaves that promise unresolvable and indistinguishable from still-in-flight.
 * So the webhook dispatcher passes a recorder and event dispatch passes
 * nothing. Scheduled triggers use the separate fail-closed policy: authority
 * loss is an actionable stop, so it writes trigger health and one terminal
 * delivery for the claimed occurrence even when an empty-work check would have
 * skipped it.
 *
 * It is deliberately a hook rather than a second copy of the gate in the
 * webhook handler — the decision has exactly one implementation, and a
 * diagnosis derived from a re-read would drift from it.
 */
export type TriggerFireSkipRecorder = (reason: TriggerFireSkipReason) => Promise<void>

type TriggerRunAdmissionPolicy = 'recheck_then_skip' | 'scheduled_fail_closed'

export type TriggerRunTarget = Omit<TriggerRunAdmissionInput, 'triggerType'> & {
  id: string
  launchRevision: string
  type: AgentTriggerType
  schedulerClaim?: { id: string; nextRunAt: Date; observedAt: Date }
}

export const normalizePayload = (payload: unknown): Prisma.InputJsonValue => {
  if (payload === null) {
    return Prisma.JsonNull as unknown as Prisma.InputJsonValue
  }
  if (
    typeof payload === 'string' ||
    typeof payload === 'number' ||
    typeof payload === 'boolean'
  ) {
    return payload
  }
  if (Array.isArray(payload)) {
    return payload as Prisma.InputJsonValue
  }
  if (payload && typeof payload === 'object') {
    return payload as Prisma.InputJsonValue
  }
  return {}
}

const findExistingDelivery = async (
  prisma: PrismaClient,
  input: { dedupeKey?: string; triggerId: string },
): Promise<{ id: string; status: string } | null> =>
  input.dedupeKey
    ? prisma.agentTriggerDelivery.findFirst({
        where: {
          ...triggerDeliveryDedupeWhere(input.dedupeKey),
          triggerId: input.triggerId,
        },
        select: { id: true, status: true },
      })
    : null

const occurrenceAlreadyHandled = (
  delivery: { id: string; status: string } | null,
  retry: RetryContext | undefined,
): boolean => {
  if (!delivery) return false
  return !(
    retry?.reuseDeliveryId === delivery.id
    && delivery.status === 'failed'
  )
}

/**
 * A dispatch that threw: a retryable failed delivery (outside the rolled-back
 * transaction), plus the trigger's health when the failure is a classified
 * authority loss. Shared with the ticket dispatcher.
 */
export const recordTriggerRunFailure = async (
  prisma: PrismaClient,
  input: {
    dedupeKey?: string
    error: unknown
    publisherJobId?: string
    launchRevision?: string
    payload: Prisma.InputJsonValue
    retry?: RetryContext
    source: string
    triggerId: string
    config?: unknown
  },
): Promise<void> => {
  const classified = input.error instanceof TriggerLaunchOriginError ? input.error : undefined
  const deferred = input.error instanceof QueueRetryAfterError ? input.error : null
  const record = (db: Pick<Prisma.TransactionClient, 'agentTriggerDelivery'>) => recordDeliveryFailure(db, {
    publisherJobId: input.publisherJobId,
    visibilityRevision: input.config === undefined ? undefined : triggerVisibilityRevision(input.config) ?? null,
    dedupeKey: input.dedupeKey,
    error: input.error,
    existingDeliveryId: input.retry?.reuseDeliveryId,
    retryLeaseUntil: input.retry?.retryLeaseUntil,
    launchRevision: input.launchRevision,
    payload: input.payload,
    retryCount: input.retry?.retryCount ?? 0,
    retryable: !classified,
    preserveRetryBudget: !!classified || deferred !== null,
    classifiedHealthFailure: !!classified,
    ...(deferred ? { deferralMs: deferred.delayMs } : {}),
    source: input.source,
    triggerId: input.triggerId,
  })
  if (!classified) { await record(prisma); return }
  await prisma.$transaction(async tx => {
    if (!await record(tx)) return
    await recordTriggerHealthFailureInTransaction(tx, {
      launchRevision: input.launchRevision,
      error: classified,
      triggerId: input.triggerId,
      expectedConfig: input.config,
    })
  })
}

/**
 * Scheduler admission before `skipWhenEmpty` is evaluated.
 *
 * A quiet channel cannot hide revoked authority forever. The same admission is
 * repeated by `queueTriggerRun` after the empty check to close the race. An
 * existing delivery wins first: a replay must never rewrite a delivered,
 * skipped or already-failed occurrence after membership changes.
 */
export const preflightScheduledTriggerRun = async (
  prisma: PrismaClient,
  input: {
    humanAuthorityAdmission?: HumanAuthorityAdmission
    dedupeKey: string
    payload: unknown
    source: string
    trigger: TriggerRunTarget
  },
): Promise<'handled' | 'ready'> => {
  const existing = await findExistingDelivery(prisma, {
    dedupeKey: input.dedupeKey,
    triggerId: input.trigger.id,
  })
  if (existing) return 'handled'

  const payload = normalizePayload(input.payload)
  try {
    await assertTriggerRunAdmission(prisma, {
      ...input.trigger,
      triggerType: input.trigger.type,
    }, input.humanAuthorityAdmission)
    return 'ready'
  } catch (error) {
    await recordTriggerRunFailure(prisma, {
      config: input.trigger.config,
      launchRevision: input.trigger.launchRevision,
      dedupeKey: input.dedupeKey,
      error,
      payload,
      source: input.source,
      triggerId: input.trigger.id,
    })
    throw error
  }
}

/** Record a structurally broken scheduled target before a full admission input exists. */
export const recordScheduledTriggerAdmissionFailure = async (
  prisma: PrismaClient,
  input: {
    dedupeKey: string
    detail: string
    config?: unknown
    launchRevision: string
    payload: unknown
    source: string
    triggerId: string
  },
): Promise<void> => {
  const existing = await findExistingDelivery(prisma, {
    dedupeKey: input.dedupeKey,
    triggerId: input.triggerId,
  })
  if (existing) return
  await recordTriggerRunFailure(prisma, {
    dedupeKey: input.dedupeKey,
    error: new TriggerLaunchOriginError('agent_channel_access_lost', input.detail),
    config: input.config,
    launchRevision: input.launchRevision,
    payload: normalizePayload(input.payload),
    source: input.source,
    triggerId: input.triggerId,
  })
}

export const queueTriggerRun = async (
  prisma: PrismaClient,
  input: {
    publisher?: OpenEventPublisher
    humanAuthorityAdmission?: HumanAuthorityAdmission
    emailArrivalReadDeps?: EmailArrivalReadDeps
    admissionPolicy?: TriggerRunAdmissionPolicy
    dedupeKey?: string
    /** See `TriggerFireSkipRecorder`: only the webhook dispatcher passes one. */
    onSkipped?: TriggerFireSkipRecorder
    /** Optional custody of a separate receipt that caused this fire. */
    canCommit?: (tx: Prisma.TransactionClient) => Promise<boolean>
    payload: unknown
    retry?: RetryContext
    source: string
    trigger: TriggerRunTarget
  },
): Promise<void | 'scope_changed'> => {
  // Repeat on delivery retry, which enters here without event dispatch. Refuse
  // before even recording a failure carrying somebody else's mail metadata.
  let mailOwner: string | null = null
  if (isJsonRecord(input.payload) && input.payload['eventType'] === EMAIL_RECEIVED_EVENT_TYPE) {
    let authorityError: unknown
    try {
      mailOwner = await resolveEmailArrivalRunOwner(prisma, {
        payload: input.payload, config: input.trigger.config, targetChannelId: input.trigger.targetChannelId,
        triggerId: input.trigger.id, agentId: input.trigger.agentId,
      }, { ...input.emailArrivalReadDeps, humanAuthorityAdmission: input.humanAuthorityAdmission })
    } catch (error) {
      if (!input.retry?.reuseDeliveryId) throw error
      authorityError = error
    }
    if (!mailOwner) {
      if (input.retry?.reuseDeliveryId) await recordDeliveryFailure(prisma, {
        error: authorityError ?? new Error('Mail arrival owner or private destination no longer authorized'),
        existingDeliveryId: input.retry.reuseDeliveryId, retryLeaseUntil: input.retry.retryLeaseUntil,
        launchRevision: input.trigger.launchRevision, payload: normalizePayload(input.payload),
        visibilityRevision: triggerVisibilityRevision(input.trigger.config) ?? null,
        retryCount: input.retry.retryCount ?? 0, retryable: authorityError !== undefined,
        source: input.source, triggerId: input.trigger.id,
      })
      return
    }
  }
  // Replays of a settled delivery never rewrite its outcome after a scope change.
  const existingDelivery = await findExistingDelivery(prisma, {
    dedupeKey: input.dedupeKey,
    triggerId: input.trigger.id,
  })
  if (occurrenceAlreadyHandled(existingDelivery, input.retry)) {
    return
  }
  const normalizedPayload = normalizePayload(input.payload)
  try {
    let admission
    try {
      admission = await assertTriggerRunAdmission(prisma, {
        ...input.trigger,
        triggerType: input.trigger.type,
      }, input.humanAuthorityAdmission, { prepareForCommit: true })
    } catch (error) {
      if (
        input.admissionPolicy !== 'scheduled_fail_closed'
        && isAgentChannelAdmissionError(error)
      ) {
        await input.onSkipped?.('agent_not_bound')
        return
      }
      throw error
    }
    const { executionOrigin, isPersonalAssistantTrigger } = admission
    const prompt = buildTriggerPrompt({
      config: input.trigger.config,
      payload: input.payload,
      source: input.source,
      triggerType: input.trigger.type,
    })
    const content = mailOwner && isJsonRecord(input.payload)
      ? appendEmailArrivalReceipt(prompt, input.payload) : prompt
    const scheduledTodo = prepareScheduledAgentTodoTrigger({
      config: input.trigger.config,
      triggerId: input.trigger.id,
    })
    const savedMessage = readScheduledMessage(input.trigger.config)
    const visibilityRevision = triggerVisibilityRevision(input.trigger.config) ?? null

    return await prisma.$transaction(async (tx) => {
      if (!await lockTriggerFireCommit(tx, input.trigger, admission, {
        source: input.source, dedupeKey: input.dedupeKey, payload: normalizedPayload, visibilityRevision,
        savedMessage: Boolean(savedMessage), retryDeliveryId: input.retry?.reuseDeliveryId,
      })) return 'scope_changed' as const
      if (input.canCommit && !await input.canCommit(tx)) return 'scope_changed' as const
      if (input.source === 'sentry:issue' && input.retry?.reuseDeliveryId && !await lockSentryDeliveryLease(tx, {
        id: input.retry.reuseDeliveryId, leaseUntil: input.retry.retryLeaseUntil, triggerId: input.trigger.id,
        source: 'sentry:issue', dedupeKey: input.dedupeKey, launchRevision: input.trigger.launchRevision, visibilityRevision,
      })) return 'scope_changed' as const
      if (!await admitOpenEventDelivery(tx, input)) return 'scope_changed' as const
      const delivery = await upsertDelivery(tx, {
        publisherJobId: input.publisher?.queueJobId,
        launchRevision: input.trigger.launchRevision,
        dedupeKey: input.dedupeKey,
        payload: normalizedPayload,
        retry: input.retry,
        source: input.source,
        triggerId: input.trigger.id,
        visibilityRevision,
      })

      if (await deliverWeeklyProjection(tx, { trigger: input.trigger, admission,
        deliveryId: delivery.id,
        payload: input.payload, source: input.source, dedupeKey: input.dedupeKey })) return
      // Existing receipts are handled before this transaction. A fresh elapsed
      // slot settles without creating a kickoff, run, or pending start.
      if (!savedMessage && input.source === 'scheduler' && !input.retry && isSupersededCronClaim(input.trigger)) {
        await tx.agentTriggerDelivery.update({ where: { id: delivery.id },
          data: { status: 'skipped', result: { reason: 'scheduled_occurrence_missed' } } })
        return
      }
      if (savedMessage) {
        await deliverScheduledMessage(tx, { trigger: input.trigger, deliveryId: delivery.id,
          message: savedMessage, organizationId: executionOrigin.organizationId })
        return
      }
      const message = await tx.message.create({
        data: {
          // A trigger kickoff is an internal directive that drives the run, not a
          // post any human made: as a `user` message it was attributed to the
          // trigger's owner and filled alert channels with plumbing signed by
          // someone who never wrote it. `system` keeps the row (audit, restart
          // replay by id) out of the channel feed and future model context
          // (listThreadMessages / loadConversation); the run still receives it as
          // its prompt via `payload.messageId`, which does not consult role.
          // Provenance for humans lives on the Triggers page delivery log.
          content,
          ...((isPersonalAssistantTrigger || scheduledTodo)
            ? {
                metadata: {
                  ...(isPersonalAssistantTrigger
                    ? { delegatedByAgentId: input.trigger.agentId }
                    : {}),
                  ...(scheduledTodo
                    ? scheduledTodo.metadata
                    : {}),
                } as Prisma.InputJsonValue,
              }
            : {}),
          role: 'system',
          threadId: input.trigger.targetThreadId,
        },
        select: { id: true },
      })

      // A scheduled task's instructions carry what they were written from (`scheduled-task-disclosure.ts`).
      const taskDisclosure = readScheduledTaskDisclosure(input.trigger.config)
      if (taskDisclosure) await stampScheduledTaskKickoff(tx, { messageId: message.id,
        organizationId: executionOrigin.organizationId, disclosure: taskDisclosure })
      if (mailOwner) {
        await insertMessageBasis(tx, {
          messageId: message.id,
          organizationId: executionOrigin.organizationId,
          basis: [{ scopeType: 'user', scopeId: mailOwner }],
        })
      }
      const actorContext = buildActorContext({
        ...(executionOrigin.authorizer ? { authorizerOrigin: executionOrigin.authorizer } : {}),
        agentId: input.trigger.agentId,
        channelId: input.trigger.targetChannelId,
        effectiveUserId: executionOrigin.userId,
        organizationId: executionOrigin.organizationId,
        projectId: executionOrigin.projectId,
        source: mailOwner && ['mailbox.events', 'comms.sync'].includes(input.source)
          && isJsonRecord(input.payload) && typeof input.payload['emailReplyScopeHash'] === 'string'
          ? EMAIL_TRIGGER_REPLY_PURPOSE : input.source,
        teamId: executionOrigin.teamId,
        threadId: input.trigger.targetThreadId,
        ...(executionOrigin.uoaIdentity
          ? { uoaIdentity: executionOrigin.uoaIdentity }
          : {}),
      })

      // Scheduled/trigger runs respect the same per-(agent, thread) claim as
      // chat replies: with a run already in flight the kickoff message waits
      // for its own follow-up instead of spawning a concurrent run. The
      // delivery/trigger bookkeeping below still records the fire.
      const claim = await claimThreadRunOrPend(tx, {
        agentId: input.trigger.agentId,
        threadId: input.trigger.targetThreadId,
        pending: {
          actorContext,
          channelId: input.trigger.targetChannelId,
          interactive: false,
          messageId: message.id,
          // Keeps this delivery with its own follow-up at drain time.
          triggerId: input.trigger.id,
          triggerDeliveryId: delivery.id,
          ...(scheduledTodo ? { todoTemplateId: scheduledTodo.todoTemplateId } : {}),
        },
      })

      if (claim === 'claimed') {
        await startAgentRun(tx, {
          actorContext,
          agentId: input.trigger.agentId,
          channelId: input.trigger.targetChannelId,
          messageId: message.id,
          organizationId: executionOrigin.organizationId,
          purpose: content,
          threadId: input.trigger.targetThreadId,
          triggerDeliveryId: delivery.id,
          triggerId: input.trigger.id,
        })
      }

      await tx.agentTriggerDelivery.update({
        where: { id: delivery.id },
        data: {
          deliveredAt: new Date(),
          status: 'delivered',
        },
      })

      await tx.agentTrigger.update({
        where: { id: input.trigger.id },
        data: {
          lastFiredAt: new Date(),
        },
      })
    })
  } catch (error) {
    if (error instanceof StaleTriggerLaunchError) {
      return 'scope_changed'
    }
    if (
      input.dedupeKey &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return
    }
    // sp-webhook: persist a retryable failed delivery (outside the rolled-back
    // tx) so the retry poller can re-attempt with backoff.
    await recordTriggerRunFailure(prisma, {
      publisherJobId: input.publisher?.queueJobId,
      config: input.trigger.config,
      launchRevision: input.trigger.launchRevision,
      dedupeKey: input.dedupeKey,
      error,
      payload: normalizedPayload,
      retry: input.retry,
      source: input.source,
      triggerId: input.trigger.id,
    })
    throw error
  }
}
