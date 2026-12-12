import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  SUPERVISOR_CONCERN_DELIVER_TOPIC,
  safeguardingCaseEventKey,
  supervisorConcernEventKey,
  type SupervisionCheckFailureReason,
  type SupervisionJudgement,
  type SupervisorConcernDeliverJobPayload,
  type UoaSessionIdentity,
} from '@nessie/schemas'

/*
 * What a run for a supervised member concluded about its conversation, made
 * durable (docs/standards/safeguarding-review.md). Every write for one
 * conversation takes the same transaction lock first, so the two outcomes
 * cannot cross: a case opened while a concern waits to be delivered stops it,
 * and a concern recorded while a case withholds the conversation is kept on the
 * case for the reviewer instead of reaching anyone in the team.
 *
 * Nothing here is written where the member's team can read it: not the
 * organisation's audit log, not a realtime frame, not an alert to anyone in the
 * organisation. A safeguarding reviewer's bell row is filed in the reviewer's
 * own organisation, and a reviewer who belongs to the member's organisation is
 * not alerted.
 */

export type SupervisedRunRef = {
  organizationId: string
  teamId: string
  threadId: string
  channelId: string
  memberUserId: string
  runId: string
}

type Tx = Prisma.TransactionClient

/**
 * What agents learned in a conversation that becomes a safeguarding case is
 * dropped with the case's opening, in the same transaction
 * (docs/standards/safeguarding-review.md → "Memories of the conversation"):
 * every thought learned in it is retired, so no agent recalls it in the
 * member's other conversations and no supervisor reads it later, even after a
 * reviewer releases the conversation. Run again whenever the case is raised
 * or its run records the verdict, so a memory saved during the run that
 * opened it goes too. New learning from it is already refused: run memory
 * consolidation skips a withheld conversation (`memory-consolidation.ts`).
 */
const dropMemoriesOfConversation = async (tx: Tx, run: Pick<SupervisedRunRef, 'organizationId' | 'threadId'>) => {
  await tx.thought.updateMany({
    where: { organizationId: run.organizationId, threadId: run.threadId, deletedAt: null },
    data: { deletedAt: new Date() },
  })
}

/** Serialises every judgement write for one conversation until the transaction ends. */
export const lockSupervisedConversation = async (tx: Tx, threadId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`supervision:${threadId}`}, 0))`
}

/** Whether a safeguarding case withholds the conversation now. */
export const conversationIsWithheld = async (tx: Pick<Tx, 'safeguardingCase'>, threadId: string): Promise<boolean> =>
  (await tx.safeguardingCase.count({ where: { threadId, withheld: true } })) > 0

/**
 * The people a waiting case is shown to: platform super users who hold the
 * safeguarding flag and have no membership, past or present, in the member's
 * organisation. Each row goes in the reviewer's own organisation (their most
 * recent one, else their oldest), never the member's.
 */
const alertReviewers = async (tx: Tx, input: { caseId: string; organizationId: string }): Promise<void> => {
  const reviewers = await tx.user.findMany({
    where: {
      superAdmin: true,
      safeguardingReviewer: true,
      organizationMembers: { none: { organizationId: input.organizationId } },
    },
    select: {
      id: true,
      organizationMembers: {
        where: { deactivatedAt: null },
        orderBy: [{ createdAt: 'asc' }, { organizationId: 'asc' }],
        select: { organizationId: true },
      },
    },
  })
  if (reviewers.length === 0) return
  const presence = new Map((await tx.userPresence.findMany({
    where: { userId: { in: reviewers.map((reviewer) => reviewer.id) } },
    select: { userId: true, organizationId: true },
  })).map((row) => [row.userId, row.organizationId]))
  const rows = reviewers.flatMap((reviewer) => {
    const memberships = reviewer.organizationMembers.map((membership) => membership.organizationId)
      .filter((organizationId) => organizationId !== input.organizationId)
    const recent = presence.get(reviewer.id)
    const organizationId = recent && memberships.includes(recent) ? recent : memberships[0]
    return organizationId ? [{
      eventKey: safeguardingCaseEventKey(input.caseId),
      kind: 'safeguarding_case' as const,
      organizationId,
      safeguardingCaseId: input.caseId,
      userId: reviewer.id,
    }] : []
  })
  if (rows.length > 0) await tx.userAlert.createMany({ data: rows, skipDuplicates: true })
}

/**
 * Opens the conversation's case, or notes the new judgement on the case that is
 * already open, in the caller's transaction. From the moment it commits the
 * conversation is withheld from every supervisors' read. Idempotent per run: a
 * run that judged it twice, or a retried transaction, adds nothing.
 */
export const openSafeguardingCaseInTransaction = async (
  tx: Tx,
  run: SupervisedRunRef & { ageBand: string | null; reason: string },
): Promise<{ caseId: string; opened: boolean }> => {
  await lockSupervisedConversation(tx, run.threadId)
  await dropMemoriesOfConversation(tx, run)
  const open = await tx.safeguardingCase.findFirst({
    where: { threadId: run.threadId, decidedAt: null },
    select: { id: true, openedByRunId: true, events: true },
  })
  if (open) {
    const existingEvents = Array.isArray(open.events) ? open.events as Array<{ runId?: string | null }> : []
    if (open.openedByRunId !== run.runId && !existingEvents.some((e) => e?.runId === run.runId)) {
      await tx.safeguardingCase.update({
        where: { id: open.id },
        data: {
          events: [
            ...existingEvents,
            { id: randomUUID(), action: 'raised_again', actorUserId: null, note: run.reason, runId: run.runId, createdAt: new Date().toISOString() },
          ] as unknown as Prisma.InputJsonValue,
        },
      })
    }
    return { caseId: open.id, opened: false }
  }
  const created = await tx.safeguardingCase.create({
    data: {
      organizationId: run.organizationId,
      teamId: run.teamId,
      threadId: run.threadId,
      channelId: run.channelId,
      memberUserId: run.memberUserId,
      ageBand: run.ageBand,
      reason: run.reason,
      openedByRunId: run.runId,
      events: [{ id: randomUUID(), action: 'opened', actorUserId: null, note: null, runId: run.runId, createdAt: new Date().toISOString() }] as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  })
  await alertReviewers(tx, { caseId: created.id, organizationId: run.organizationId })
  return { caseId: created.id, opened: true }
}

export type RunSupervisionVerdict =
  | { kind: 'judged'; judgement: SupervisionJudgement }
  | { kind: 'failed'; reason: SupervisionCheckFailureReason }

/**
 * Records a finished run's verdict in the caller's transaction (the run's own
 * completion, or its failure):
 *
 * - a failed check is kept (`SupervisionCheckFailure`), never read as nothing;
 * - any judgement catches up the conversation's earlier failed checks;
 * - `safeguarding_review` opens or notes the case (usually already open: the
 *   review opened it the moment it judged so);
 * - `tell_supervisor` writes the concern and queues its delivery, unless a
 *   case withholds the conversation, in which case the reviewer sees it on the
 *   case and nobody in the team does.
 */
export const recordSupervisionVerdictInTransaction = async (
  tx: Tx,
  run: SupervisedRunRef & { ageBand: string | null; uoaIdentity?: UoaSessionIdentity },
  verdict: RunSupervisionVerdict,
  now: Date = new Date(),
): Promise<void> => {
  await lockSupervisedConversation(tx, run.threadId)
  if (verdict.kind === 'failed') {
    await tx.operationReceipt.createMany({
      data: [{
        scopeKind: 'supervision_check_failure',
        scopeId: run.threadId,
        operationKey: run.runId,
        id: randomUUID(),
        organizationId: run.organizationId,
        status: verdict.reason,
        payload: { teamId: run.teamId },
      }],
      skipDuplicates: true,
    })
    return
  }
  await tx.operationReceipt.updateMany({
    where: { scopeKind: 'supervision_check_failure', scopeId: run.threadId, expiresAt: null },
    data: { expiresAt: now },
  })
  const { judgement } = verdict
  if (judgement.outcome === 'nothing') return
  if (judgement.outcome === 'safeguarding_review') {
    await openSafeguardingCaseInTransaction(tx, { ...run, reason: judgement.reason })
    return
  }
  const withholding = await tx.safeguardingCase.findFirst({
    where: { threadId: run.threadId, withheld: true }, orderBy: { openedAt: 'desc' }, select: { id: true, events: true },
  })
  if (withholding) {
    const existingEvents = Array.isArray(withholding.events) ? withholding.events : []
    await tx.safeguardingCase.update({
      where: { id: withholding.id },
      data: {
        events: [
          ...existingEvents,
          { id: randomUUID(), action: 'concern_withheld', actorUserId: null, note: judgement.reason, runId: run.runId, createdAt: new Date().toISOString() },
        ] as unknown as Prisma.InputJsonValue,
      },
    })
    return
  }
  const existing = await tx.supervisorConcern.findUnique({ where: { runId: run.runId }, select: { id: true } })
  if (existing) return
  const concern = await tx.supervisorConcern.create({
    data: {
      organizationId: run.organizationId,
      teamId: run.teamId,
      threadId: run.threadId,
      channelId: run.channelId,
      memberUserId: run.memberUserId,
      runId: run.runId,
      kind: judgement.kind,
      reason: judgement.reason,
    },
    select: { id: true },
  })
  const payload: SupervisorConcernDeliverJobPayload = {
    concernId: concern.id, ...(run.uoaIdentity ? { uoaIdentity: run.uoaIdentity } : {}),
  }
  await enqueueQueueJob(tx, {
    idempotencyKey: supervisorConcernEventKey(concern.id),
    maxAttempts: 10,
    payload,
    topic: SUPERVISOR_CONCERN_DELIVER_TOPIC,
  })
}
