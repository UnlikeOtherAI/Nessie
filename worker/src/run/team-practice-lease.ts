import { recallLedgerDbOf, tryLockPracticeMemory } from '@nessie/memory'
import { Prisma, type PrismaClient, type TeamPracticeReview } from '@prisma/client'

type Claim = Pick<TeamPracticeReview, 'id' | 'claimOwner'>
const live = ({ id, claimOwner }: Claim) => Prisma.sql`id = ${id}::uuid AND claim_owner = ${claimOwner}::uuid
  AND expires_at > clock_timestamp() AND claimed_at > clock_timestamp() - interval '5 minutes'`

export const renewPracticeClaim = (prisma: PrismaClient, row: Claim) =>
  prisma.$transaction(async tx => {
    await lockReview(tx, row.id)
    return tx.$executeRaw`UPDATE team_practice_reviews SET claimed_at = clock_timestamp() WHERE ${live(row)}`
  })

// A time predicate in SELECT FOR UPDATE can run before the lock wait.
export const lockReview = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw`SELECT id FROM team_practice_reviews WHERE id=${id}::uuid FOR UPDATE`

/** Check after any potentially blocking work. The row stays locked through
 * the consuming write, including when the old owner is the only delivery. */
export const holdsPracticeClaim = async (tx: Prisma.TransactionClient, row: Claim) => {
  await lockReview(tx, row.id)
  const held = await tx.$queryRaw<unknown[]>`SELECT id FROM team_practice_reviews WHERE ${live(row)}`
  return held.length > 0
}

export const requirePracticeClaim = async (tx: Prisma.TransactionClient, row: Claim) => {
  if (!await holdsPracticeClaim(tx, row)) throw new Error('Expired practice claim.')
}

export const transitionPractice = (prisma: PrismaClient, row: TeamPracticeReview,
  data: Prisma.TeamPracticeReviewUpdateInput) => prisma.$transaction(async tx => {
  await requirePracticeClaim(tx, row)
  const { id, version, claimOwner, decision } = row
  return tx.teamPracticeReview.update({ where: { id, version, claimOwner, decision }, data })
})

// Discovery takes no locks. Recheck eligibility inside the team fence so
// another replica can safely seal or discard the same batch in the meantime.
const deadConsolidation = Prisma.sql`SELECT idempotency_key FROM queue_jobs
  WHERE topic='memory.run.consolidate' AND status='dead'`
const abandoned = Prisma.sql`stage IN ('reserved','filed') AND started_at <= now() - interval '15 minutes'
  AND 'memory-run-consolidate:' || run_id::text IN (${deadConsolidation})`
const unassessed = Prisma.sql`decision='pending' AND source_digest IS NULL AND attempt=0
  AND (expires_at <= now() OR 'memory-run-consolidate:' || run_id::text IN (${deadConsolidation}))`
const overdue = Prisma.sql`decision IN ('pending','checking','requested','rewriting','approved')
  AND source_digest IS NOT NULL AND expires_at <= now()`

export const sweepExpiredPracticeReviews = async (prisma: PrismaClient) => {
  const work = await prisma.$queryRaw<{ team_id: string; run_id: string }[]>`
    SELECT team_id, run_id FROM memory_consolidation_progress WHERE ${abandoned}
    UNION
    SELECT team_id, run_id FROM team_practice_reviews WHERE ${unassessed} OR ${overdue}
    LIMIT 100`
  const teams = new Map<string, string[]>()
  for (const { team_id, run_id } of work) {
    const runs = teams.get(team_id) ?? []
    runs.push(run_id)
    teams.set(team_id, runs)
  }
  let closed = 0
  for (const [teamId, runs] of teams) {
    closed += await prisma.$transaction(async tx => {
      if (!await tryLockPracticeMemory(recallLedgerDbOf(tx), teamId)) return 0
      const scope = Prisma.sql`team_id=${teamId}::uuid AND run_id=ANY(${runs}::uuid[])`
      await tx.$queryRaw`SELECT run_id FROM memory_consolidation_progress WHERE ${scope} ORDER BY run_id FOR UPDATE`
      await tx.$executeRaw`UPDATE memory_consolidation_progress SET stage='complete', candidates=NULL
        WHERE ${scope} AND ${abandoned}`
      await tx.$executeRaw`WITH stranded AS (
        SELECT id FROM team_practice_reviews WHERE ${scope} AND ${unassessed} ORDER BY id FOR UPDATE SKIP LOCKED
      ) DELETE FROM team_practice_reviews WHERE id IN (SELECT id FROM stranded)`
      return tx.$executeRaw`WITH due AS (
        SELECT id FROM team_practice_reviews WHERE ${scope} AND ${overdue} ORDER BY id FOR UPDATE SKIP LOCKED
      ) UPDATE team_practice_reviews SET decision='private', reason='deadline_elapsed',
        claimed_at=NULL, claim_owner=NULL WHERE id IN (SELECT id FROM due)`
    })
  }
  return closed
}
