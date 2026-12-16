import { setTimeout as delay } from 'node:timers/promises'
import { lockPracticeMemory, withTransaction, type ConsolidationConfig,
  type ConsolidationMemoryCandidate, type ConsolidationThreadMessage } from '@nessie/memory'
import type { RunMemoryConsolidateJobPayload } from '@nessie/schemas'
import type { Pool, PoolClient } from 'pg'
import { practiceSourceDigest } from './team-practice-source.js'

type Progress = { stage: string; candidates: ConsolidationMemoryCandidate[] | null; source_digest: string }
const complete = { stage: 'complete', candidates: [] }

const lockSource = async (db: PoolClient, threadId: string, messages: ConsolidationThreadMessage[]) => {
  const { rows } = await db.query(`SELECT id, content, edited_at FROM messages m
    WHERE thread_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM message_basis_scopes b WHERE b.message_id=m.id)
    FOR SHARE`, [threadId, messages.map(m => m.id)])
  if (practiceSourceDigest(rows) !== practiceSourceDigest(messages)) {
    throw new Error('Consolidation source changed. Retry with the current snapshot.')
  }
}

// Give the one selector time to persist its answer. A duplicate must not
// race to file a fallback episode while it is still selecting. A crashed
// selector cannot block recovery past the original reservation's grace period.
const awaitSelection = async (pool: Pool, runId: string, digest: string) => {
  for (let wait = 25; ; wait = Math.min(wait * 2, 1000)) {
    const active = await pool.query(`SELECT 1 FROM memory_consolidation_progress
      WHERE run_id=$1 AND source_digest=$2 AND stage='reserved' AND candidates IS NULL
        AND started_at > clock_timestamp() - interval '30 seconds'`, [runId, digest])
    if (!active.rowCount) return
    await delay(wait)
  }
}

/** A durable reservation spends the single extraction attempt. No connection
 * stays checked out while inference runs. Racing deliveries use the first
 * committed plan, or reconstruct just the episode after an interrupted call. */
export const consolidationCheckpoint = (pool: Pool, { runId, source }: RunMemoryConsolidateJobPayload):
NonNullable<ConsolidationConfig['checkpoint']> => ({
  async select(messages, build) {
    const digest = practiceSourceDigest(messages)
    const reserved = await withTransaction(pool, async db => {
      await lockPracticeMemory(db, source.teamId)
      const result = await db.query(`WITH claimed AS (
        UPDATE runs SET memory_consolidation_started_at = clock_timestamp() WHERE id = $1::uuid AND agent_id = $2::uuid
          AND thread_id = $3::uuid AND memory_consolidation_started_at IS NULL RETURNING id
        ) INSERT INTO memory_consolidation_progress(run_id, stage, source_digest, team_id, started_at)
          SELECT id, 'reserved', $4, $5::uuid, clock_timestamp() FROM claimed`,
      [runId, source.agentId, source.threadId, digest, source.teamId])
      if (!result.rowCount) return result
      // Lock every affected receipt first. Predicates on a locking statement
      // can be evaluated before it waits, and now() is the transaction start.
      const drafts = [runId, source.teamId]
      await db.query(`SELECT id FROM team_practice_reviews WHERE run_id=$1 AND team_id=$2
        AND decision='pending' AND source_digest IS NULL AND attempt=0 ORDER BY id FOR UPDATE`, drafts)
      await db.query(`UPDATE team_practice_reviews SET expires_at=clock_timestamp() + interval '15 minutes'
        WHERE run_id=$1 AND team_id=$2 AND decision='pending' AND source_digest IS NULL AND attempt=0
          AND expires_at > clock_timestamp()`, drafts)
      await db.query(`DELETE FROM team_practice_reviews WHERE run_id=$1 AND team_id=$2
        AND decision='pending' AND source_digest IS NULL AND attempt=0
        AND (expires_at IS NULL OR expires_at <= clock_timestamp())`, drafts)
      return result
    })
    if (!reserved.rowCount) await awaitSelection(pool, runId, digest)
    const plan = await withTransaction(pool, async db => {
      await lockPracticeMemory(db, source.teamId)
      const { rows: [progress] } = await db.query<Progress>(
        `SELECT stage, candidates, source_digest FROM memory_consolidation_progress
          WHERE run_id=$1 AND team_id=$2 FOR UPDATE`, [runId, source.teamId])
      // Completed pre-upgrade runs have a reservation without a progress record.
      if (!progress || progress.stage === 'complete' || progress.stage === 'sealed') return selectedPlan(progress)
      if (progress.source_digest !== digest) {
        if (progress.stage !== 'reserved') return { ...complete, stage: 'changed' }
        await lockSource(db, source.threadId, messages)
        await db.query(`DELETE FROM team_practice_reviews WHERE run_id=$1 AND team_id=$2
          AND decision='pending' AND source_digest IS NULL AND attempt=0`, [runId, source.teamId])
        await db.query(`UPDATE memory_consolidation_progress SET source_digest=$2, candidates=NULL
          WHERE run_id=$1`, [runId, digest])
        return false
      }
      if (progress.candidates || progress.stage !== 'reserved') return selectedPlan(progress)
      return reserved.rowCount === 1
    })
    if (typeof plan !== 'boolean') return plan
    const candidates = await build(pool, plan)
    return withTransaction(pool, async db => {
      await lockPracticeMemory(db, source.teamId)
      await lockSource(db, source.threadId, messages)
      const { rows: [winner] } = await db.query<Progress>(`UPDATE memory_consolidation_progress
        SET candidates=COALESCE(candidates, $2::jsonb)
        WHERE run_id=$1 AND stage='reserved' AND source_digest=$3 AND team_id=$4 RETURNING stage, candidates`,
      [runId, JSON.stringify(candidates), digest, source.teamId])
      if (winner) return selectedPlan(winner)
      // Discard may finish between resetting an edited snapshot and saving
      // its deterministic episode. A closed run needs no further filing.
      if (!plan) {
        const closed = await db.query(`SELECT 1 FROM memory_consolidation_progress
          WHERE run_id=$1 AND team_id=$2 AND stage='complete'`, [runId, source.teamId])
        if (closed.rowCount) return complete
      }
      throw new Error('Consolidation advanced during selection. Retry from checkpoint.')
    })
  },
  file: (messages, write) => withTransaction(pool, async db => {
    await lockPracticeMemory(db, source.teamId)
    const empty = { candidateCount: 0, captured: [], duplicateCount: 0 }
    const forgotten = await db.query(`SELECT 1 FROM thoughts WHERE organization_id=$1
      AND metadata->>'memory_source_forgotten'='true'
      AND (metadata->>'source_run_id'=$2 OR metadata->'memory_forgotten_run_ids' ? $2) LIMIT 1`,
    [source.organizationId, runId])
    if (forgotten.rowCount) return { ...empty, skippedReason: 'memory_source_forgotten' }
    await lockSource(db, source.threadId, messages)
    // All candidates for this snapshot commit together with the filed marker.
    const filed = await db.query(`UPDATE memory_consolidation_progress SET stage='filed'
      WHERE run_id=$1 AND stage='reserved' AND source_digest=$2 AND team_id=$3 RETURNING run_id`,
    [runId, practiceSourceDigest(messages), source.teamId])
    if (!filed.rowCount) return empty
    return write(db)
  }),
})

const selectedPlan = (row?: Progress) =>
  row ? { stage: row.stage, candidates: row.candidates ?? [] } : complete
