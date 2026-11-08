import { Prisma } from '@prisma/client'

/**
 * A run's session on one computer (contract §11.1,
 * `docs/sessions-and-concurrency.md`): the `sessionId` every concurrent
 * command carries.
 *
 * It belongs to the run's continuation chain, not to one run row: a run that
 * parks on its computer work and resumes as a continuation is the same agent
 * run, and its commands keep running in the same session. It opens with the
 * chain's first command on the computer and closes when the chain ends (the
 * `runs_executor_run_session_run_ended` trigger), the owner presses Stop on
 * the computer, the lease ends, or the team is paused or disconnected. Every
 * close rings the computer's doorbell (`executor_run_sessions_close_daemon_wake`).
 */

export const EXECUTOR_RUN_SESSION_CLOSE_REASONS = [
  'run_ended', 'owner_stopped', 'lease_ended', 'team_paused', 'disconnected',
] as const
export type ExecutorRunSessionCloseReason = typeof EXECUTOR_RUN_SESSION_CLOSE_REASONS[number]

/** What a command refused because its run's session was stopped on the computer answers. */
export const EXECUTOR_SESSION_STOPPED_RESULT = {
  code: 'EXECUTOR_SESSION_STOPPED',
  message: 'The computer\'s owner stopped this agent\'s work on the computer.',
  reason: 'owner_stopped',
  success: false,
} as const

/** The first run of `runId`'s continuation chain (`nessie_executor_run_chain_root`). */
export const executorRunChainRoot = async (tx: Prisma.TransactionClient, runId: string): Promise<string> => {
  const rows = await tx.$queryRaw<Array<{ id: string | null }>>(Prisma.sql`
    SELECT nessie_executor_run_chain_root(${runId}::uuid)::text AS id`)
  return rows[0]?.id ?? runId
}

/**
 * After a command answers: a session whose chain has already ended — one a
 * person's later approval opened, such as a reviewed workspace promotion —
 * closes once nothing of it is still on the computer.
 */
export const closeExecutorRunSessionIfDone = async (
  tx: Prisma.TransactionClient, sessionId: string, now = new Date(),
): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    UPDATE executor_run_sessions s SET closed_at = ${now}, close_reason = 'run_ended'
    WHERE s.id = ${sessionId}::uuid AND s.closed_at IS NULL
      AND NOT nessie_executor_run_chain_live(s.run_id)
      AND NOT EXISTS (
        SELECT 1 FROM executor_commands c
        WHERE c.run_session_id = s.id AND c.state IN ('leased', 'accepted', 'started')
      )`)
}

export type OpenedExecutorRunSession = { stopped: false; sessionId: string } | { stopped: true }

/**
 * The open session of this run's chain on this computer, opened now when
 * there is none. A chain the owner stopped on this computer stays off it:
 * its later commands are refused rather than given a new session, or Stop
 * would last only until the agent's next call.
 */
export const openExecutorRunSession = async (
  tx: Prisma.TransactionClient,
  input: { executorId: string; runId: string; actorUserId: string | null; leaseId: string | null },
): Promise<OpenedExecutorRunSession> => {
  const runId = await executorRunChainRoot(tx, input.runId)
  // Serialise opens of one chain on one computer, so two calls in one batch share a session.
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`executor-run-session:${runId}:${input.executorId}`}, 0))`)
  const stopped = await tx.executorRunSession.findFirst({
    where: { executorId: input.executorId, runId, closeReason: 'owner_stopped' }, select: { id: true },
  })
  if (stopped) return { stopped: true }
  const open = await tx.executorRunSession.findFirst({
    where: { executorId: input.executorId, runId, closedAt: null }, select: { id: true },
  })
  if (open) return { stopped: false, sessionId: open.id }
  const created = await tx.executorRunSession.create({
    data: { executorId: input.executorId, runId, actorUserId: input.actorUserId, leaseId: input.leaseId },
    select: { id: true },
  })
  return { stopped: false, sessionId: created.id }
}

/** Closes open sessions; each close rings the computer, whose next poll carries it. */
export const closeExecutorRunSessions = async (
  tx: Pick<Prisma.TransactionClient, 'executorRunSession'>,
  where: { executorId?: string; leaseId?: string; ids?: string[] },
  reason: ExecutorRunSessionCloseReason,
  now = new Date(),
): Promise<number> => {
  if (!where.executorId && !where.leaseId && !where.ids) throw new Error('A session close names what it closes.')
  const closed = await tx.executorRunSession.updateMany({
    where: {
      closedAt: null,
      ...(where.executorId ? { executorId: where.executorId } : {}),
      ...(where.leaseId ? { leaseId: where.leaseId } : {}),
      ...(where.ids ? { id: { in: where.ids } } : {}),
    },
    data: { closedAt: now, closeReason: reason },
  })
  return closed.count
}
