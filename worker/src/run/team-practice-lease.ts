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

/** Expiry is independent of deliveries and their retry budgets. Multiple
 * workers can sweep in parallel, skipping any rows another writer owns. */
export const sweepExpiredPracticeReviews = async (prisma: PrismaClient) => {
  // Unsealed drafts have no verdict to preserve. Their key must be reusable
  // even if the source run died before enqueueing consolidation.
  await prisma.$executeRaw`WITH stranded AS (
    SELECT t.id FROM team_practice_reviews t
    WHERE t.decision='pending' AND t.source_digest IS NULL AND t.attempt=0
      AND (t.expires_at <= now() OR EXISTS (SELECT 1 FROM queue_jobs q
        WHERE q.idempotency_key='memory-run-consolidate:' || t.run_id::text
          AND q.topic='memory.run.consolidate' AND q.status='dead'))
    LIMIT 100 FOR UPDATE OF t SKIP LOCKED
  ) DELETE FROM team_practice_reviews WHERE id IN (SELECT id FROM stranded)`
  await prisma.$executeRaw`WITH abandoned AS (
    SELECT p.run_id FROM memory_consolidation_progress p
    JOIN queue_jobs q ON q.idempotency_key='memory-run-consolidate:' || p.run_id::text
    WHERE p.stage IN ('reserved','filed') AND p.started_at <= now() - interval '15 minutes'
      AND q.topic='memory.run.consolidate' AND q.status='dead'
    LIMIT 100 FOR UPDATE OF p SKIP LOCKED
  ) UPDATE memory_consolidation_progress SET stage='complete', candidates=NULL
    WHERE run_id IN (SELECT run_id FROM abandoned)`
  return prisma.$executeRaw`WITH due AS (
    SELECT id FROM team_practice_reviews
    WHERE decision IN ('pending','checking','requested','rewriting','approved')
      AND source_digest IS NOT NULL AND expires_at <= now()
    ORDER BY expires_at, id LIMIT 100 FOR UPDATE SKIP LOCKED
  ) UPDATE team_practice_reviews SET decision='private', reason='deadline_elapsed',
    claimed_at=NULL, claim_owner=NULL WHERE id IN (SELECT id FROM due)`
}
