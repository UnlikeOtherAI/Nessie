import { Prisma, type PrismaClient } from '@prisma/client'
import { lockRootAccountingScopeInTransaction } from '@nessie/team-admin'

const RETENTION_MS = 60 * 60_000

/** The transport clock starts after the work closes, not while a receipt is still needed. */
const mayRetire = (cutoff: Date) => Prisma.sql`
  a.terminal_at <= ${cutoff} AND NOT EXISTS (
    SELECT 1 FROM runs r LEFT JOIN runs root
      ON root.id = COALESCE(r.goal_budget_root_run_id, r.delegation_root_run_id, r.id)
    WHERE r.id = a.run_id AND (
      r.status IN ('pending', 'running', 'waiting_approval', 'waiting_input')
      OR root.status IN ('pending', 'running', 'waiting_approval', 'waiting_input')
      OR r.finished_at IS NULL OR r.finished_at > ${cutoff}
      OR (root.id IS NOT NULL AND (root.finished_at IS NULL OR root.finished_at > ${cutoff}))
      OR EXISTS (SELECT 1 FROM queue_jobs q WHERE q.run_id IN (r.id, root.id)
        AND q.status IN ('pending', 'processing'))
      OR EXISTS (SELECT 1 FROM run_invocations i
        WHERE i.root_run_id = COALESCE(root.id, r.id) AND i.state IN ('reserved', 'closed_unknown'))
      OR (root.goal_budget_state IS NOT NULL
        AND jsonb_typeof(root.goal_budget_state->'reservations') IS DISTINCT FROM 'array')
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE
        WHEN jsonb_typeof(root.goal_budget_state->'reservations') = 'array'
          THEN root.goal_budget_state->'reservations' ELSE '[]'::jsonb END) liability
        WHERE liability->>'state' IN ('reserved', 'unknown'))
    )
  )`

/**
 * Retain replayable receipts while their original work or accounting can recover.
 * Scope is optional for bounded maintenance; the ordinary cluster sweep covers all runs.
 */
export const sweepExpiredLocalInferenceTransport = async (
  prisma: PrismaClient,
  now = new Date(),
  scope?: { runId: string },
): Promise<void> => {
  await prisma.localInferenceAttempt.updateMany({
    where: {
      ...(scope ? { runId: scope.runId } : {}),
      deadlineAt: { lte: now },
      state: { in: ['queued', 'leased', 'accepted'] },
    },
    data: { failureReason: 'deadline_exceeded', state: 'expired', terminalAt: now },
  })
  const cutoff = new Date(now.getTime() - RETENTION_MS)
  const candidates = await prisma.$queryRaw<Array<{ id: string; runId: string }>>(Prisma.sql`
    SELECT a.id::text AS id, a.run_id::text AS "runId" FROM local_inference_attempts a
    WHERE ${mayRetire(cutoff)} ${scope ? Prisma.sql`AND a.run_id = ${scope.runId}::uuid` : Prisma.empty}
    ORDER BY a.terminal_at, a.id LIMIT 200`)
  for (const runId of new Set(candidates.map(attempt => attempt.runId))) {
    await prisma.$transaction(async tx => {
      const run = await tx.run.findUnique({ where: { id: runId },
        select: { id: true, goalBudgetRootRunId: true, delegationRootRunId: true,
          goalOwnerId: true, goalOwnerKind: true } })
      const rootRunId = run?.goalBudgetRootRunId ?? run?.delegationRootRunId ?? runId
      // Match admission and receipt settlement: root, physical run, then attempt.
      const root = rootRunId === runId ? run : await tx.run.findUnique({
        where: { id: rootRunId }, select: { id: true, goalOwnerId: true, goalOwnerKind: true },
      })
      await lockRootAccountingScopeInTransaction(tx, root ?? {
        id: rootRunId, goalOwnerId: null, goalOwnerKind: null,
      })
      await tx.$queryRaw(Prisma.sql`SELECT id FROM runs
        WHERE id IN (${rootRunId}::uuid, ${runId}::uuid) ORDER BY id FOR NO KEY UPDATE`)
      const currentRoot = await tx.run.findUnique({ where: { id: rootRunId },
        select: { goalOwnerId: true, goalOwnerKind: true } })
      if (currentRoot?.goalOwnerId !== root?.goalOwnerId
        || currentRoot?.goalOwnerKind !== root?.goalOwnerKind) return
      const currentRun = await tx.run.findUnique({ where: { id: runId },
        select: { goalBudgetRootRunId: true, delegationRootRunId: true } })
      const currentRootRunId = currentRun?.goalBudgetRootRunId ?? currentRun?.delegationRootRunId ?? runId
      if (currentRun && currentRootRunId !== rootRunId) return
      const ids = candidates.filter(attempt => attempt.runId === runId)
        .map(attempt => Prisma.sql`${attempt.id}::uuid`)
      // Admission may have resumed the run after selection; recheck under its locks.
      await tx.$executeRaw(Prisma.sql`DELETE FROM local_inference_attempts a
        WHERE a.id IN (${Prisma.join(ids)}) AND ${mayRetire(cutoff)}`)
    })
  }
}
