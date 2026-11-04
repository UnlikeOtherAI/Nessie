import type { Pool } from 'pg'

import type { LearningCaptureEvidence } from './learning-record.js'

/** Bounded structural evidence only: never copy tool arguments or results into extraction. */
export const loadLearningCaptureEvidence = async (
  pool: Pick<Pool, 'query'>, runId: string,
): Promise<LearningCaptureEvidence> => {
  const [tools, held] = await Promise.all([
    pool.query(`SELECT id::text, tool_name AS name, success AS succeeded FROM tool_calls
      WHERE run_id = $1::uuid AND parent_tool_call_id IS NULL ORDER BY started_at, id LIMIT 50`, [runId]),
    pool.query(`SELECT DISTINCT t.id::text, COALESCE(t.metadata->>'kind', 'knowledge') AS kind,
      left(COALESCE(t.metadata->'learning'->>'descriptor', t.content), 200) AS descriptor
      FROM thought_recalls r JOIN thoughts t ON t.id = r.thought_id
      WHERE r.run_id = $1::uuid AND t.deleted_at IS NULL ORDER BY t.id::text LIMIT 10`, [runId]),
  ])
  return { runId, tools: tools.rows as LearningCaptureEvidence['tools'],
    existing: held.rows as LearningCaptureEvidence['existing'] }
}
