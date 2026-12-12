import type { LearningMetadata } from './learning-record.js'

/** Timestamp ties fail closed: a same-millisecond pass never revives a withdrawn revision. */
export const mirrorRememberLearningState = async (
  db: { query: (sql: string, values?: unknown[]) => Promise<unknown> },
  input: { thoughtId: string; revisionId: string; state: LearningMetadata['state'];
    stateReason: unknown; stateAt: number },
): Promise<void> => {
  await db.query(`UPDATE thoughts SET metadata = jsonb_set(metadata, '{learning}',
    (metadata->'learning') || jsonb_build_object('state', $3::text, 'stateReason', $4::jsonb,
      'stateAt', $5::bigint)), updated_at = now()
    WHERE id = $1::uuid AND deleted_at IS NULL AND metadata->>'remember_revision_id' = $2
      AND metadata->'learning' IS NOT NULL
      AND (COALESCE((metadata->'learning'->>'stateAt')::bigint, 0) < $5::bigint
        OR (COALESCE((metadata->'learning'->>'stateAt')::bigint, 0) = $5::bigint
          AND (metadata->'learning'->>'state' = $3::text
            OR ($3::text IN ('suspended', 'stale', 'rejected', 'superseded', 'tombstoned')
              AND metadata->'learning'->>'state' IN ('candidate', 'provisional', 'active')))))`,
  [input.thoughtId, input.revisionId, input.state, JSON.stringify(input.stateReason), input.stateAt])
}
