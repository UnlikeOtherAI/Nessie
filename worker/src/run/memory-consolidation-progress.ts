import { lockPracticeMemory, withTransaction, type ConsolidationConfig,
  type ConsolidationMemoryCandidate } from '@nessie/memory'
import type { RunMemoryConsolidateJobPayload } from '@nessie/schemas'
import type { Pool } from 'pg'
import { practiceSourceDigest } from './team-practice-source.js'

type Progress = { stage: string; candidates: ConsolidationMemoryCandidate[] | null; source_digest: string }
const complete = { stage: 'complete', candidates: [] }

/** Keep the optional model call outside any open transaction. A lost connection
 * releases this run's selection lock. Its committed reservation tells the next
 * selector to reconstruct only the deterministic episode if no plan survived. */
export const consolidationCheckpoint = (pool: Pool, { runId, source }: RunMemoryConsolidateJobPayload):
NonNullable<ConsolidationConfig['checkpoint']> => ({
  async select(messages, build) {
    const client = await pool.connect()
    let discard = false
    try {
      await client.query("SELECT pg_advisory_lock(hashtext('memory_selection'), hashtext($1))", [runId])
      const digest = practiceSourceDigest(messages)
      const reserved = await client.query(`WITH claimed AS (
        UPDATE runs SET memory_consolidation_started_at = now() WHERE id = $1::uuid AND agent_id = $2::uuid
          AND thread_id = $3::uuid AND memory_consolidation_started_at IS NULL RETURNING id
        ), bound AS (
          UPDATE team_practice_reviews SET expires_at=now() + interval '15 minutes'
          WHERE run_id IN (SELECT id FROM claimed) AND decision='pending' AND source_digest IS NULL
        ) INSERT INTO memory_consolidation_progress(run_id, stage, source_digest)
          SELECT id, 'reserved', $4 FROM claimed`, [runId, source.agentId, source.threadId, digest])
      const { rows: [progress] } = await client.query<Progress>(
        'SELECT stage, candidates, source_digest FROM memory_consolidation_progress WHERE run_id=$1', [runId])
      // Completed pre-upgrade runs have a reservation without a progress record.
      if (!progress || progress.stage === 'complete') return complete
      if (progress.source_digest !== digest) return { ...complete, stage: 'changed' }
      if (progress.candidates || progress.stage !== 'reserved') {
        return { stage: progress.stage, candidates: progress.candidates ?? [] }
      }
      const candidates = await build(client, reserved.rowCount === 1)
      await client.query(`UPDATE memory_consolidation_progress SET candidates=$2::jsonb
        WHERE run_id=$1 AND stage='reserved'`, [runId, JSON.stringify(candidates)])
      return { stage: 'reserved', candidates }
    } finally {
      try {
        await client.query("SELECT pg_advisory_unlock(hashtext('memory_selection'), hashtext($1))", [runId])
      } catch { discard = true }
      client.release(discard)
    }
  },
  file: write => withTransaction(pool, async db => {
    await lockPracticeMemory(db, source.teamId)
    // All candidates for this run commit together with the filed marker.
    // A competing delivery waits, then skips the entire already-filed plan.
    const filed = await db.query(`UPDATE memory_consolidation_progress SET stage='filed'
      WHERE run_id=$1 AND stage='reserved' RETURNING run_id`, [runId])
    const empty = { candidateCount: 0, captured: [], duplicateCount: 0 }
    if (!filed.rowCount) return empty
    const forgotten = await db.query(`SELECT 1 FROM thoughts WHERE organization_id=$1
      AND metadata->>'memory_source_forgotten'='true'
      AND (metadata->>'source_run_id'=$2 OR metadata->'memory_forgotten_run_ids' ? $2) LIMIT 1`,
    [source.organizationId, runId])
    if (forgotten.rowCount) return { ...empty, skippedReason: 'memory_source_forgotten' }
    return write(db)
  }),
})
