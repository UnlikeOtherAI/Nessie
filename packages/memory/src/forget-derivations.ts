import type { RecallLedgerDb } from './recalls.js'

/** Called after authorized retirement, in its transaction. Source atoms, never matching prose, name derivatives. */
export const retireMemoryDerivations = async (db: RecallLedgerDb, thoughtId: string): Promise<void> => {
  await db.query(`WITH root AS (
    SELECT id, organization_id, team_id, metadata->>'source_run_id' AS source_run,
      ARRAY(SELECT jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(metadata->'source_message_ids') = 'array'
          THEN metadata->'source_message_ids' ELSE '[]'::jsonb END))
        || ARRAY[metadata->>'source_message_id'] AS source_messages
    FROM thoughts WHERE id = $1::uuid AND deleted_at IS NOT NULL FOR UPDATE
  ), retired AS (
    UPDATE thoughts t SET deleted_at = COALESCE(t.deleted_at, now()),
      applied_count = 0, passed_count = 0, failed_count = 0,
      metadata = COALESCE(t.metadata, '{}'::jsonb) || '{"remember_admission":"forgotten"}'::jsonb
        || CASE WHEN t.id = root.id THEN '{"memory_source_forgotten":true}'::jsonb ELSE '{}'::jsonb END,
      updated_at = now()
    FROM root WHERE t.organization_id = root.organization_id
      AND t.team_id IS NOT DISTINCT FROM root.team_id
      AND (t.id = root.id OR (t.deleted_at IS NULL
        AND t.metadata->>'memory_origin' = 'post_run_consolidation'
        AND t.memory_type = 'episodic' AND t.memory_category = 'intent' AND (
          (root.source_run IS NOT NULL AND t.metadata->>'source_run_id' = root.source_run)
          OR t.metadata->'source_message_ids' ?| array_remove(root.source_messages, NULL)
          OR t.metadata->>'source_message_id' = ANY(root.source_messages))))
    RETURNING t.id
  ), cleared AS (
    DELETE FROM thought_recalls WHERE thought_id IN (SELECT id FROM retired) RETURNING id
  ) SELECT count(*) FROM retired`, [thoughtId])
}
