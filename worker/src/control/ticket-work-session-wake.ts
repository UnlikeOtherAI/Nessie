import {
  executorHeartbeatCutoff, executorLocalMcpObservationIsFresh, ticketQuestionState, TICKET_QUESTION_AWAITING_REPORT,
} from '@nessie/db'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  agentClosedTicketWorkSessions,
  isFirstTicketReviewTurn,
  lockTicketWorkPoliciesInTransaction,
  ticketWorkSessionOriginsOf,
} from '@nessie/executor-manage'
import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  ExecutorLocalMcpReportSchema,
  TicketChangedStoredConfigSchema,
  type TicketWorkSessionJobPayload,
  type TicketWorkWakeReason,
} from '@nessie/schemas'

import { settleTicketDelivery, type DeliveryBase } from './ticket-trigger-settle.js'
import { createTicketWorkSeam } from './ticket-work.js'
import type { TicketWorkSeam } from './ticket-work-seam.js'
import type { RetryContext } from './trigger-run.js'
import { lockThreadRunSlot } from '../run/thread-serialization.js'

/**
 * `ticket-work.session`: one of a ticket's own coding sessions ended a turn,
 * was interrupted, failed or closed, as its machine's heartbeat reported it
 * (docs/plans/2026-09-23-ticket-driven-agents/ticket-work.md → "Session wakes
 * (T5)"; the intake is `ticket-work-session-intake.ts` in executor-manage).
 *
 * The record is woken through the ticket-work seam — so its limits, its
 * machine, the target channel and the wake budget are checked as for any
 * other wake, and the wake counts against `wakesPerTicket` — with the reason
 * the status names and one line of what happened. Exactly one delivery row per
 * report of it, deduped on the job's own key, `session:<id>:<turn>:<status>`.
 * A recovered first review waits for a fresh Computer report before queuing
 * the kickoff that will read its verdict.
 * It is skipped (`no_longer_applies`, the row says so) when the record is no
 * longer `active` — parked, queued, waiting for its machine or ended — when a
 * turn-ended wake's turn, or a later one, was already seen to end by a wait or
 * review of the agent's own (`lastObservedTurn`), and when a closed session is
 * one the agent closed itself: the agent knows, and a second wake would only
 * repeat it. It is skipped too when the session is no longer the ticket's on
 * the machine the work holds now: the intake read the record in the
 * heartbeat's transaction, and before this job ran the work may have moved
 * off the machine the session runs on (`session_origins`), or let the session
 * go — the agent closed it, the work was released from its machine, or a
 * later report closed it. A closed wake's session has already left the live
 * set, by the report that enqueued it, so only its machine is asked. An
 * interruption or a failure of a session still the ticket's always wakes. All
 * of it is read under the thread's run slot and the record's policy rows,
 * shared — the locks the wake itself then takes, in the same order — so the
 * tools' observation, a machine's return, a dequeue (the slot), a suspension,
 * an end and a hand-over (the policy row) each land before the read, never
 * between it and the wake; and a wait that sees the turn while this wake
 * still pends behind its run withdraws it (`ticket-work-session-withdraw.ts`).
 *
 * Nothing the session said reaches the wake: only its turn, its status and a
 * categorical reason. The agent reads the rest with its coding tools.
 */

const REASON_OF: Record<TicketWorkSessionJobPayload['status'], TicketWorkWakeReason> = {
  working: 'reminder',
  waiting_for_input: 'session_turn_ended',
  interrupted: 'session_interrupted',
  failed: 'session_failed',
  closed: 'session_closed',
}

/** "turn 4 ended", "interrupted: max_turn_minutes", "failed", "closed" — the wake row's one line. */
export const ticketWorkSessionWakeSummary = (wake: Pick<TicketWorkSessionJobPayload, 'reason' | 'status' | 'turn'>): string => {
  switch (wake.status) {
    case 'working': return 'the coding session has an engineering question'
    case 'waiting_for_input': return `the coding session's turn ${wake.turn} ended`
    case 'interrupted': return `the coding session was interrupted${wake.reason ? `: ${wake.reason}` : ''}`
    case 'failed': return `the coding session failed${wake.reason ? `: ${wake.reason}` : ''}`
    case 'closed': return 'the coding session closed'
  }
}

/** What the reason codes an interruption carries mean for the next step: the plan's glossary. */
const INTERRUPTED_BECAUSE: Readonly<Record<string, string>> = {
  max_turn_minutes: 'It hit its per-turn time limit and can resume: send it "continue".',
  host_lost: 'Its machine restarted under it: send it "continue where you left off".',
}

const wakeText = (wake: TicketWorkSessionJobPayload): string => {
  switch (wake.status) {
    case 'working':
      return `Coding session ${wake.sessionId} has a provider question in turn ${wake.turn}. Read coding_session_list for its role, `
        + `then coding_session_wait on that role. Check that request ${wake.questionId} is still pending before answering it. `
        + 'Answer engineering questions with coding_session_answer. '
        + 'Leave permissions, secrets, sign-in, board pickup and consent to the person.'
    case 'waiting_for_input':
      return `This ticket's coding session ended turn ${wake.turn} and waits for its next instruction. Read what it `
        + 'said with coding_session_wait, then send it what the work needs next, or check the pull request.'
    case 'interrupted':
      return `This ticket's coding session was interrupted in turn ${wake.turn}${wake.reason ? ` (${wake.reason})` : ''}. `
        + (INTERRUPTED_BECAUSE[wake.reason ?? ''] ?? 'Read what it said with coding_session_wait before you decide.')
    case 'failed':
      return `This ticket's coding session failed${wake.reason ? ` (${wake.reason})` : ''} and cannot continue. Start `
        + 'a new session whose brief says what was already done, and the pull request if there is one.'
    case 'closed':
      return 'This ticket\'s coding session closed. If the work still needs a coding agent, start a new session whose '
        + 'brief says what was already done.'
  }
}

const observedTurn = (value: Prisma.JsonValue | null | undefined, sessionId: string): number | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const turn = (value as Record<string, unknown>)[sessionId]
  return typeof turn === 'number' ? turn : undefined
}

const reviewComputerIsReady = async (tx: Prisma.TransactionClient, executorId: string, now: Date) => {
  // Match the question wake's lock ordering. A signature accepted concurrently
  // must be visible either here or to the report that requeues this delivery.
  await tx.$queryRaw`SELECT id FROM executors WHERE id = ${executorId}::uuid FOR SHARE NOWAIT`
  const machine = await tx.executor.findUnique({ where: { id: executorId }, select: {
    lastSeenAt: true, localMcp: true, localMcpObservedAt: true, status: true,
  } })
  if (!machine || machine.status !== 'online' || !machine.lastSeenAt || machine.lastSeenAt < executorHeartbeatCutoff(now)
    || !executorLocalMcpObservationIsFresh(machine.localMcpObservedAt?.getTime(), now)) return false
  const bridge = ExecutorLocalMcpReportSchema.safeParse(machine.localMcp).data
    ?.find(entry => entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  return bridge?.available === true && executorLocalMcpObservationIsFresh(Date.parse(bridge.observedAt), now)
}

export const dispatchTicketWorkSession = async (
  prisma: PrismaClient,
  wake: TicketWorkSessionJobPayload,
  options: { now?: Date; retry?: RetryContext; seam?: TicketWorkSeam;
    humanAuthorityAdmission?: HumanAuthorityAdmission } = {},
): Promise<void> => {
  const record = await prisma.agentTicketWork.findUnique({
    where: { id: wake.workId },
    select: {
      agentId: true, id: true, organizationId: true, projectId: true, taskId: true, threadId: true,
      trigger: {
        select: { agentId: true, config: true, enabled: true, id: true, status: true, targetChannelId: true },
      },
    },
  })
  const trigger = record?.trigger
  // A record or trigger gone since the report: nothing to deliver against.
  if (!record || !trigger?.agentId) return
  const agentId = trigger.agentId
  const question = wake.questionId ? { questionId: wake.questionId } : {}
  const base: DeliveryBase = {
    eventType: 'session',
    originKind: 'system',
    session: {
      sessionId: wake.sessionId, status: wake.status, turn: wake.turn, ...question,
        ...(wake.reason ? { reason: wake.reason } : {}),
    },
    taskId: record.taskId,
  }
  const dedupeKey = `session:${wake.sessionId}:${wake.turn}:${wake.questionId ?? wake.status}`
  const retry = options.retry ? { retry: options.retry } : {}
  const resumeWhenSkipped = wake.questionId ? TICKET_QUESTION_AWAITING_REPORT
    : wake.status === 'waiting_for_input' && wake.turn === 1 ? 'machine_offline' as const : undefined
  const config = TicketChangedStoredConfigSchema.safeParse(trigger.config)
  // A trigger switched off ends its work; one in error keeps it and wakes none of it.
  const refusal = !config.success ? 'config_invalid' as const
    : !trigger.enabled || trigger.status !== 'active' ? 'trigger_disabled' as const
      : null
  if (refusal || !config.success) {
    await settleTicketDelivery(prisma, {
      base, decision: { kind: 'skip', reason: refusal ?? 'config_invalid', source: 'session' }, dedupeKey,
      triggerId: trigger.id, resumeWhenSkipped, ...retry,
    })
    return
  }
  const seam = options.seam ?? createTicketWorkSeam(prisma, options.humanAuthorityAdmission)
  const candidate = {
          agentId, config: config.data, id: trigger.id, organizationId: record.organizationId,
          targetChannelId: trigger.targetChannelId,
        }
  const preparedTrigger = await seam.prepare?.({ trigger: candidate, workId: record.id }) ?? candidate
  const reason = REASON_OF[wake.status]
  await settleTicketDelivery(prisma, {
    base,
    decision: { kind: 'follow', source: 'session', untrusted: false, wakeReason: reason, workId: record.id },
    dedupeKey,
    triggerId: trigger.id,
    ...retry,
    resumeWhenSkipped,
    act: async (tx, deliveryId) => {
      await lockThreadRunSlot(tx, { agentId, threadId: record.threadId })
      const pinned = await tx.agentTicketWork.findUnique({ where: { id: record.id }, select: { policyId: true } })
      await lockTicketWorkPoliciesInTransaction(tx, { policyId: pinned?.policyId ?? null, triggerId: trigger.id })
      const fresh = await tx.agentTicketWork.findUnique({
        where: { id: record.id },
        select: { deliveryReceipt: true, executorId: true, lastObservedTurn: true, policyId: true,
          sessionIds: true, sessionOrigins: true, status: true },
      })
      if (fresh?.status !== 'active') return { outcome: 'refused', reason: 'no_longer_applies' }
      const seen = observedTurn(fresh.lastObservedTurn, wake.sessionId)
      const alreadySeen = wake.status === 'waiting_for_input' && seen !== undefined && wake.turn <= seen
      const closedItself = wake.status === 'closed'
        && agentClosedTicketWorkSessions(fresh.lastObservedTurn).includes(wake.sessionId)
      // Still the ticket's, on the machine the work holds now: a job read before the work moved or
      // let the session go speaks for a session that is no longer this work's.
      const letGo = wake.status !== 'closed' && !fresh.sessionIds.includes(wake.sessionId)
      if (alreadySeen || closedItself || letGo) {
        return { outcome: 'refused', reason: 'no_longer_applies' }
      }
      if (wake.status === 'working') {
        const state = await ticketQuestionState(tx, { ...fresh, agentId,
          taskId: record.taskId, organizationId: record.organizationId }, wake)
        if (state === 'unavailable') return { outcome: 'refused', reason: TICKET_QUESTION_AWAITING_REPORT }
        if (state === 'gone') return { outcome: 'refused', reason: 'no_longer_applies' }
      }
      const origin = ticketWorkSessionOriginsOf(fresh.sessionOrigins)[wake.sessionId]
      if (origin?.role === 'reviewer' && isFirstTicketReviewTurn(fresh.deliveryReceipt, wake)
        && !await reviewComputerIsReady(tx, origin.executorId, options.now ?? new Date())) {
        return { outcome: 'refused', reason: 'machine_offline' }
      }
      return seam.wakeTicketWork(tx, {
        deliveryId,
        event: {
          createdAt: options.now ?? new Date(),
          described: { summary: ticketWorkSessionWakeSummary(wake), text: wakeText(wake) },
          eventType: 'session',
          id: wake.sessionId,
          kind: 'session',
          session: { sessionId: wake.sessionId, turn: wake.turn, ...question },
        },
        machineLess: false,
        reason,
        resumes: false,
        task: { id: record.taskId, projectId: record.projectId },
        trigger: preparedTrigger,
        untrusted: false,
        workId: record.id,
      })
    },
  })
}
