import { lockLiveTriggerAgent } from './trigger-fire-commit.js'
import { isDeepStrictEqual } from 'node:util'
import { consumePrivateTicketOwnerGrant, preparePrivateTicketOwnerGrant,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AgentReminderAuthorizationSchema,
  AGENT_REMINDER_PURPOSE,
  TICKET_WORK_LIVE_STATUSES,
  TicketChangedStoredConfigSchema,
} from '@nessie/schemas'
import { agentReminderThreadRefusal } from '@nessie/team-admin'
import { channelInTeamWhere, readRunAuthorityOrigin, resolveChannelOwningTeamId, runTriggerContributorsAreCurrent,
} from '@nessie/db'

import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { settleTicketDelivery } from './ticket-trigger-settle.js'
import { rearmProgressingSession } from './ticket-session-check.js'
import { lockTicketWake } from './ticket-wake-lock.js'
import { createTicketWorkSeam } from './ticket-work.js'
import type { TicketWorkSeam } from './ticket-work-seam.js'
import type { RetryContext } from './trigger-run.js'
import { claimThreadRunOrPend, lockThreadRunSlot } from '../run/thread-serialization.js'

/**
 * Delivering due `check_back_in` reminders (docs/standards/ticket-work.md →
 * "Reminders, the quiet wake and the sweep"). The scheduler tick that fires
 * scheduled triggers calls `sweepDueAgentReminders` too, and each reminder is
 * claimed with `FOR UPDATE SKIP LOCKED` inside the transaction that delivers
 * it, so two workers never both fire one and a crash leaves it pending.
 *
 * - **In ticket work** it is the record's `reminder` wake through the work
 *   seam — a `ticket.work` run, counted in its `wakeCount`, with the
 *   record's policy re-checked at bind — and one delivery row deduped on
 *   `reminder:<id>`. A wake that throws leaves a failed, retryable delivery,
 *   which the delivery-retry poller re-attempts; the reminder itself is then
 *   fired, because the delivery owns its outcome.
 * - **Outside ticket work** it wakes the agent in the same conversation as
 *   itself under its original human sponsor. Its noninteractive run drains alone.
 *   The reminder is marked `undeliverable` if the agent loses access to the conversation.
 */

type DueReminder = { id: string; workId: string | null }

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)

/** Lock one due reminder for this transaction, or learn another worker has it. */
const lockPendingReminder = async (tx: Prisma.TransactionClient, id: string): Promise<boolean> => {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM agent_reminders WHERE id = ${id}::uuid AND status = 'pending' FOR UPDATE SKIP LOCKED`)
  return rows.length > 0
}

const markFired = (tx: Pick<Prisma.TransactionClient, 'agentReminder'>, id: string, at: Date) =>
  tx.agentReminder.updateMany({ where: { id, status: 'pending' }, data: { status: 'fired', firedAt: at } })

/**
 * The prompt a conversation reminder wakes with. The note is the agent's own
 * words, handed back to it.
 */
const conversationKickoff = (reminder: { note: string; createdAt: Date; dueAt: Date }, now: Date): string => {
  const at = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  const minutes = Math.round((reminder.dueAt.getTime() - reminder.createdAt.getTime()) / 60_000)
  return [
    `You asked at ${at(reminder.createdAt)} to check back in this conversation after ${minutes} minutes, `
      + `and it is now ${at(now)}. Your note: ${JSON.stringify(reminder.note)}.`,
    'Act as yourself. No person is waiting for a reply right now. Check what '
      + 'you were waiting for, and say here what the people in this conversation should know. If it is still not '
      + 'ready, you may call check_back_in again.',
  ].join('\n')
}

const fireConversationReminder = async (
  prisma: PrismaClient, id: string, now: Date, admission?: HumanAuthorityAdmission,
): Promise<void> => {
  const candidate = await prisma.agentReminder.findUnique({ where: { id },
    select: { authorizationOrigin: true } })
  const original = AgentReminderAuthorizationSchema.safeParse(candidate?.authorizationOrigin)
  if (!original.success || original.data.kind !== 'human' || !admission) return
  const sponsor = original.data.origin
  const prepared = await preparePrivateTicketOwnerGrant(admission, { origin: sponsor, ownerUserId: sponsor.userId })
  if (prepared.decision.status === 'denied') {
    await prisma.agentReminder.updateMany({
      where: { id, status: 'pending', workId: null, dueAt: { lte: now },
        authorizationOrigin: { equals: original.data as Prisma.InputJsonValue } },
      data: { status: 'cancelled', cancelledReason: 'undeliverable' },
    })
    return
  }
  if (prepared.decision.status !== 'allowed') return
  await prisma.$transaction(async (tx) => {
    if (!(await lockPendingReminder(tx, id))) return
    const reminder = await tx.agentReminder.findUniqueOrThrow({
      where: { id },
      select: { agentId: true, threadId: true, note: true, createdAt: true,
        dueAt: true, workId: true, createdByRunId: true, authorizationOrigin: true },
    })
    const authorization = AgentReminderAuthorizationSchema.safeParse(reminder.authorizationOrigin)
    if (reminder.workId || reminder.dueAt > now || !reminder.createdByRunId
      || !authorization.success || !isDeepStrictEqual(authorization.data, original.data)) return
    const thread = await tx.thread.findUniqueOrThrow({
      where: { id: reminder.threadId },
      select: {
        channelId: true,
        channel: {
          select: { organizationId: true, projectId: true, type: true, visibility: true,
            members: { where: { userId: sponsor.userId }, select: { userId: true } } },
        },
      },
    })
    await lockThreadRunSlot(tx, reminder)
    const cancel = () => tx.agentReminder.update({
      where: { id }, data: { status: 'cancelled', cancelledReason: 'undeliverable' },
    })
    if (!await lockLiveTriggerAgent(tx, reminder.agentId) || await agentReminderThreadRefusal(tx, reminder)) {
      await cancel()
      return
    }
    const teamId = await resolveChannelOwningTeamId(tx, {
      channelId: thread.channelId, organizationId: thread.channel.organizationId,
    })
    if (sponsor.organizationId !== thread.channel.organizationId || sponsor.teamId !== teamId
      || (thread.channel.members.length === 0
        && (thread.channel.type !== 'standard' || thread.channel.visibility !== 'public'))
      || !await tx.channel.count({ where: { id: thread.channelId, ...channelInTeamWhere(teamId, sponsor.userId) } })) {
      await cancel()
      return
    }
    const agent = await tx.agent.findFirst({
      where: { id: reminder.agentId, organizationId: sponsor.organizationId, teamId, deletedAt: null },
      select: { visibility: true, ownerUserId: true },
    })
    if (!agent || (agent.visibility === 'private' && agent.ownerUserId !== sponsor.userId)) {
      await cancel()
      return
    }

    const [parent] = await tx.$queryRaw<{ id: string; parentTriggerId: string; rootTriggerId: string }[]>`
      SELECT r.id,
        COALESCE(proof.nested_lineage->>'triggerId', r.trigger_id::text) AS "parentTriggerId",
        COALESCE(proof.nested_lineage->>'rootTriggerId', r.trigger_id::text) AS "rootTriggerId"
      FROM runs r JOIN independent_run_admission_receipts proof ON proof.run_id = r.id AND proof.verified
      WHERE r.id = ${reminder.createdByRunId}::uuid AND r.agent_id = ${reminder.agentId}::uuid
        AND r.thread_id = ${reminder.threadId}::uuid
    `
    const parentActor = parent && await readRunAuthorityOrigin(tx, {
      runId: parent.id, organizationId: sponsor.organizationId,
    })
    if (!parent?.parentTriggerId || !parent.rootTriggerId
      || !isDeepStrictEqual(parentActor?.actionContext.authorizerOrigin, sponsor)
      || !await runTriggerContributorsAreCurrent(tx, parent.id)) {
      await cancel()
      return
    }

    const decision = await consumePrivateTicketOwnerGrant(tx, prepared.grant, {
      ownerUserId: sponsor.userId, organizationId: sponsor.organizationId, teamId: sponsor.teamId, origin: sponsor,
    })
    if (decision.status === 'denied') {
      await cancel()
      return
    }
    if (decision.status !== 'allowed') return
    if (decision.entitlements.kind === 'local' && !await tx.teamMember.findUnique({
      where: { teamId_userId: { teamId: sponsor.teamId, userId: sponsor.userId } },
      select: { userId: true },
    })) {
      await cancel()
      return
    }

    const [trigger] = await tx.$queryRaw<{ id: string; launchRevision: string }[]>`
      SELECT id, launch_revision AS "launchRevision" FROM agent_triggers
      WHERE managed_source_key = ${`agent-reminder:${id}`} AND agent_id = ${reminder.agentId}::uuid
        AND target_channel_id = ${thread.channelId}::uuid AND target_thread_id = ${reminder.threadId}::uuid
        AND type = 'event' AND enabled AND status = 'active' AND retired_at IS NULL
      FOR NO KEY UPDATE
    `
    if (!trigger) return
    const kickoff = await tx.message.create({
      data: {
        threadId: reminder.threadId,
        role: 'system',
        content: conversationKickoff(reminder, now),
        metadata: { agentReminder: { reminderId: id } },
      },
      select: { id: true },
    })
    const delivery = await tx.agentTriggerDelivery.create({
      data: {
        triggerId: trigger.id, launchRevision: trigger.launchRevision, source: AGENT_REMINDER_PURPOSE,
        dedupeKey: id, status: 'delivered', deliveredAt: now,
        payload: { reminderId: id, messageId: kickoff.id, parentRunId: parent.id,
          organizationId: sponsor.organizationId, teamId: sponsor.teamId, responsibleUserId: sponsor.userId,
          responsibleSubject: sponsor.uoaIdentity?.subject ?? sponsor.userId },
      },
      select: { id: true },
    })
    await tx.agentTrigger.update({ where: { id: trigger.id }, data: {
      lastFiredAt: now, nestedParentTriggerId: parent.parentTriggerId, nestedRootTriggerId: parent.rootTriggerId,
    } })
    await markFired(tx, id, now)
    const occurrence = { triggerId: trigger.id, triggerDeliveryId: delivery.id, launchParentRunId: parent.id }
    const actorContext = buildAgentActorContext({
      agentId: reminder.agentId,
      channelId: thread.channelId,
      effectiveUserId: null,
      organizationId: thread.channel.organizationId,
      projectId: thread.channel.projectId,
      source: AGENT_REMINDER_PURPOSE,
      teamId,
      authorizerOrigin: sponsor,
      threadId: reminder.threadId,
    })
    actorContext.actionContext.machineSourceId = id
    const claim = await claimThreadRunOrPend(tx, {
      agentId: reminder.agentId,
      threadId: reminder.threadId,
      pending: {
        actorContext,
        channelId: thread.channelId,
        interactive: false,
        messageId: kickoff.id,
        replyPlacement: 'channel',
        ...occurrence,
      },
    })
    if (claim === 'claimed') {
      await startAgentRun(tx, {
        actorContext,
        agentId: reminder.agentId,
        channelId: thread.channelId,
        messageId: kickoff.id,
        organizationId: thread.channel.organizationId,
        purpose: `Reminder: ${reminder.note}`,
        ...occurrence,
        threadId: reminder.threadId,
      })
    }
  })
}

type TicketReminderOptions = { seam?: TicketWorkSeam; retry?: RetryContext; now?: Date;
  humanAuthorityAdmission?: HumanAuthorityAdmission }

/**
 * A ticket work reminder as the record's `reminder` wake. Also the
 * delivery-retry poller's arm for a failed reminder delivery, which reuses its
 * row and claims nothing: the reminder already fired.
 */
export const fireTicketWorkReminder = async (
  prisma: PrismaClient,
  reminderId: string,
  options: TicketReminderOptions = {},
): Promise<void> => {
  const now = options.now ?? new Date()
  const reminder = await prisma.agentReminder.findUnique({
    where: { id: reminderId },
    select: {
      id: true,
      dueAt: true, automaticCheck: true,
      work: {
        select: {
          id: true,
          taskId: true,
          projectId: true,
          threadId: true,
          status: true,
          organizationId: true,
          trigger: { select: { id: true, agentId: true, config: true, targetChannelId: true } },
        },
      },
    },
  })
  const work = reminder?.work
  const trigger = work?.trigger
  const live = work !== null && work !== undefined && LIVE.has(work.status)
  const parked = work?.status === 'parked'
  if (!reminder || !work || !trigger?.agentId || !live || parked) {
    // Ended work cancels its reminders in the transaction that ends it, and
    // parked work in the move that parks it; a record that lost its trigger
    // ended first. Nothing is left to wake: parked work waits for people.
    await prisma.agentReminder.updateMany({
      where: { id: reminderId, status: 'pending' },
      data: { status: 'cancelled', cancelledReason: parked ? 'work_parked' : 'work_ended' },
    })
    if (options.retry?.reuseDeliveryId) {
      await prisma.agentTriggerDelivery.updateMany({
        where: { id: options.retry.reuseDeliveryId, status: 'failed', nextRetryAt: options.retry.retryLeaseUntil },
        data: { status: 'skipped', errorMessage: 'no_longer_applies', nextRetryAt: null },
      })
    }
    return
  }
  if (reminder.automaticCheck && !options.retry && await rearmProgressingSession(prisma, {
    organizationId: work.organizationId, projectId: work.projectId, taskId: work.taskId,
    agentId: trigger.agentId, workId: work.id,
  }, reminder.id, now)) return
  const config = TicketChangedStoredConfigSchema.safeParse(trigger.config)
  const seam = options.seam ?? createTicketWorkSeam(prisma, options.humanAuthorityAdmission)
  const agentId = trigger.agentId
  const candidate = {
              id: trigger.id,
              agentId,
              organizationId: work.organizationId,
              targetChannelId: trigger.targetChannelId,
              config: config.success ? config.data : undefined!,
            }
  const preparedTrigger = config.success
    ? await seam.prepare?.({ trigger: candidate, workId: work.id }) ?? candidate : null
  await settleTicketDelivery(prisma, {
    triggerId: trigger.id,
    dedupeKey: `reminder:${reminder.id}`,
    base: { reminderId: reminder.id, taskId: work.taskId, eventType: 'reminder', originKind: 'system' },
    decision: config.success
      ? { kind: 'follow', source: 'reminder', workId: work.id, wakeReason: 'reminder', untrusted: false }
      : { kind: 'skip', source: 'reminder', reason: 'config_invalid' },
    ...(options.retry
      ? { retry: options.retry }
      : {
          // Lock the record before its reminder, matching teardown.
          claim: async (tx) => {
            await lockTicketWake(tx, work.id, work.taskId)
            return (await lockPendingReminder(tx, reminder.id)) && (await markFired(tx, reminder.id, now)).count > 0
          },
        }),
    ...(config.success
      ? {
          act: (tx, deliveryId) => seam.wakeTicketWork(tx, {
            trigger: preparedTrigger!,
            task: { id: work.taskId, projectId: work.projectId },
            event: { id: reminder.id, eventType: 'reminder', createdAt: reminder.dueAt, kind: 'reminder' },
            workId: work.id,
            reason: 'reminder',
            untrusted: false,
            machineLess: false,
            resumes: false,
            deliveryId,
          }),
        }
      : {}),
  })
  // A wake that threw left a failed, retryable delivery and rolled the claim
  // back: the delivery now owns the outcome, so the reminder is spent.
  await markFired(prisma, reminder.id, now)
}

/**
 * The scheduler tick's reminders: every pending reminder that is due, oldest
 * first — except a ticket reminder whose delivery already exists, which the
 * delivery-retry poller owns.
 */
export const sweepDueAgentReminders = async (
  prisma: PrismaClient,
  input: { limit: number; now?: Date; seam?: TicketWorkSeam; humanAuthorityAdmission?: HumanAuthorityAdmission },
): Promise<void> => {
  const now = input.now ?? new Date()
  const due = await prisma.$queryRaw<DueReminder[]>(Prisma.sql`
    SELECT r.id, r.work_id AS "workId"
    FROM agent_reminders r
    LEFT JOIN agent_ticket_work w ON w.id = r.work_id
    WHERE r.status = 'pending'
      AND r.due_at <= ${now}
      AND (r.work_id IS NOT NULL OR (r.authorization_origin->>'kind' = 'human' AND EXISTS (
        SELECT 1 FROM agent_triggers rule WHERE rule.managed_source_key = 'agent-reminder:' || r.id::text
          AND rule.enabled AND rule.status = 'active' AND rule.retired_at IS NULL
      )))
      AND NOT EXISTS (
        SELECT 1 FROM agent_trigger_deliveries d
        WHERE d.trigger_id = w.trigger_id AND d.dedupe_key = 'reminder:' || r.id::text
      )
    ORDER BY r.due_at ASC
    LIMIT ${input.limit}
  `)
  for (const reminder of due) {
    try {
      if (reminder.workId) {
        await fireTicketWorkReminder(prisma, reminder.id, { now, ...(input.seam ? { seam: input.seam } : {}),
          humanAuthorityAdmission: input.humanAuthorityAdmission })
      } else {
        await fireConversationReminder(prisma, reminder.id, now, input.humanAuthorityAdmission)
      }
    } catch (error) {
      // One reminder that throws never stalls the rest; it stays pending and
      // the next tick tries it again.
      console.error('[worker.reminder-sweep] fire failed', JSON.stringify({ reminderId: reminder.id }), error)
    }
  }
}
