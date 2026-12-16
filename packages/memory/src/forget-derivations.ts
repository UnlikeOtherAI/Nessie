import { THOUGHT_TEAM_JOINS_SQL, thoughtInTeamSql } from './scopes.js'
import type { RecallLedgerDb } from './recalls.js'

// Global order for practice writes: team advisory lock first, then the
// consolidation progress row, then review receipts. Skip resources a write
// does not need. Never acquire the team fence while holding a row lock.
// Publication and Forget take this fence before touching a thought row.
const practiceKeys = "hashtext('team_practice_memory'), hashtext($1::uuid::text)"
export const tryLockPracticeMemory = async (db: RecallLedgerDb, teamId: string): Promise<boolean> => {
  const result = await db.query(`SELECT 1 WHERE pg_try_advisory_xact_lock(${practiceKeys})`, [teamId])
  return result.rows.length === 1
}

export const lockPracticeMemory = async (db: RecallLedgerDb, teamId: string): Promise<void> => {
  await db.query(`SELECT 1 FROM pg_advisory_xact_lock(${practiceKeys})`, [teamId])
}

/** Called after authorized retirement, in its transaction. Source atoms, never matching prose, name derivatives. */
export const retireMemoryDerivations = async (db: RecallLedgerDb, thoughtId: string,
  scope: { organizationId: string; teamId: string }): Promise<void> => {
  await db.query(`WITH RECURSIVE scoped AS NOT MATERIALIZED (
    SELECT th.* FROM thoughts th ${THOUGHT_TEAM_JOINS_SQL}
    WHERE th.organization_id = $2::uuid AND ${thoughtInTeamSql(3)}
  ), root AS (
    SELECT id, $3::uuid AS team_id, metadata->>'source_run_id' AS source_run,
      CASE WHEN jsonb_typeof(metadata->'memory_forgotten_run_ids') = 'array'
        THEN metadata->'memory_forgotten_run_ids' ELSE '[]'::jsonb END AS forgotten_runs,
      ARRAY(SELECT jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(metadata->'source_message_ids') = 'array'
          THEN metadata->'source_message_ids' ELSE '[]'::jsonb END))
        || ARRAY[metadata->>'source_message_id'] AS source_messages
    FROM scoped WHERE id = $1::uuid AND deleted_at IS NOT NULL
  ), affected(id) AS (
    SELECT t.id FROM scoped t CROSS JOIN root
    WHERE (t.id = root.id OR (EXISTS (
        SELECT 1 FROM team_practice_reviews review WHERE review.thought_id = t.id AND review.team_id = root.team_id
          AND (review.run_id::text = root.source_run
            OR review.evidence->'messageIds' ?| array_remove(root.source_messages, NULL))
      )) OR (t.deleted_at IS NULL AND (
        t.metadata->>'memory_origin' = 'user_authored_team_message'
        OR (t.metadata->>'memory_origin' = 'post_run_consolidation'
          AND t.memory_type <> 'procedural')) AND (
          (root.source_run IS NOT NULL AND t.metadata->>'source_run_id' = root.source_run)
          OR t.metadata->'source_message_ids' ?| array_remove(root.source_messages, NULL)
          OR t.metadata->>'source_message_id' = ANY(root.source_messages))))
    UNION
    SELECT t.id FROM affected a
      CROSS JOIN root
      JOIN LATERAL (
        SELECT r.run_id FROM thought_recalls r WHERE r.thought_id = a.id
          AND (r.was_injected OR r.was_referenced OR r.applied_at IS NOT NULL)
        UNION
        SELECT review.run_id FROM team_practice_reviews review
          WHERE review.team_id = root.team_id AND review.decision = 'share'
            AND review.evidence->'replaces' ? a.id::text
      ) r ON true
      JOIN LATERAL (
        SELECT d.id FROM thoughts d WHERE d.metadata->>'source_run_id' = r.run_id::text
          AND d.metadata->>'memory_origin' IN ('post_run_consolidation', 'private_practice_source')
        UNION ALL
        SELECT review.thought_id FROM team_practice_reviews review
          WHERE review.run_id = r.run_id AND review.team_id = root.team_id AND review.decision = 'share'
      ) derivative ON true
      JOIN scoped t ON t.id = derivative.id
  ), affected_runs AS (
    SELECT DISTINCT r.run_id::text AS id FROM thought_recalls r JOIN affected a ON a.id = r.thought_id
    WHERE r.run_id IS NOT NULL AND (r.was_injected OR r.was_referenced OR r.applied_at IS NOT NULL)
    UNION SELECT jsonb_array_elements_text(root.forgotten_runs) FROM root
  ), retired AS (
    UPDATE thoughts t SET deleted_at = COALESCE(t.deleted_at, now()),
      embedding = NULL, embedding_model = NULL, dims = NULL,
      applied_count = 0, passed_count = 0, failed_count = 0,
      metadata = COALESCE(t.metadata, '{}'::jsonb)
        || '{"remember_admission":"forgotten","memory_source_forgotten":true}'::jsonb
        || CASE WHEN t.id = root.id THEN jsonb_build_object('memory_forgotten_run_ids',
          COALESCE((SELECT jsonb_agg(id) FROM affected_runs), '[]'::jsonb)) ELSE '{}'::jsonb END,
      updated_at = now()
    FROM root WHERE t.id IN (SELECT id FROM affected)
    RETURNING t.id
  ), cleared AS (
    DELETE FROM thought_recalls WHERE thought_id IN (SELECT id FROM retired) RETURNING id
  ) SELECT count(*) FROM retired`, [thoughtId, scope.organizationId, scope.teamId])
}
