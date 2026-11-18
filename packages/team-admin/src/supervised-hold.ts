import type { PrismaClient, RunStatus } from '@prisma/client'

/**
 * Where the supervisors' read of one conversation stops while a supervised
 * member's newest messages wait for their judgement
 * (docs/standards/member-supervision.md → "Held until judged").
 *
 * A run that works for a supervised member judges the conversation in its
 * completion review, and a safeguarding judgement withholds the whole
 * conversation before the reply is published. Until that review has run, what
 * the member just said must not be readable either: it may be the very thing
 * the judgement keeps from the supervisors. So the read ends at the first
 * message of the member's that no finished run has judged yet, while:
 *
 * - a run is still working in the conversation — started by that message, or
 *   started before it and still going (its later review sees it); or
 * - the message is younger than `SUPERVISED_HOLD_GRACE_MS`, the time a run takes
 *   to be decided and started after the message arrives.
 *
 * A message no run ever answers (a group conversation where no agent replies)
 * is released when the grace ends: no judgement will come for it. Everything
 * after the first held message — the member's later messages and any agent
 * message — is held with it. Structural facts only: who wrote what, when, and
 * the runs' own states.
 */

/** How long a message waits for its run to start before it is released unjudged. */
export const SUPERVISED_HOLD_GRACE_MS = 2 * 60_000

const ACTIVE_RUN_STATUSES: RunStatus[] = ['pending', 'running', 'waiting_approval', 'waiting_input']

type HoldDb = Pick<PrismaClient, 'message' | 'run'>

export const supervisorHeldFrom = async (
  db: HoldDb,
  input: { threadId: string; memberUserId: string; now?: Date },
): Promise<Date | null> => {
  const now = input.now ?? new Date()
  const [lastJudged, active] = await Promise.all([
    db.run.findFirst({
      where: { threadId: input.threadId, status: { notIn: ACTIVE_RUN_STATUSES }, finishedAt: { not: null } },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true },
    }),
    db.run.findMany({
      where: { threadId: input.threadId, status: { in: ACTIVE_RUN_STATUSES } },
      select: { createdAt: true, triggerMessageId: true },
    }),
  ])
  const graceFrom = new Date(now.getTime() - SUPERVISED_HOLD_GRACE_MS)
  // Only the member's messages since the last finished run can still wait,
  // and with no run working, only those still inside the grace.
  const judgedUntil = lastJudged?.finishedAt ?? null
  const since = active.length > 0 ? judgedUntil
    : judgedUntil && judgedUntil > graceFrom ? judgedUntil : graceFrom
  const waiting = await db.message.findMany({
    where: {
      threadId: input.threadId,
      userId: input.memberUserId,
      role: 'user',
      ...(since ? { createdAt: { gt: since } } : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, createdAt: true },
  })
  const held = waiting.find((message) => message.createdAt > graceFrom || active.some((run) =>
    run.triggerMessageId === message.id || run.createdAt <= message.createdAt))
  return held?.createdAt ?? null
}
