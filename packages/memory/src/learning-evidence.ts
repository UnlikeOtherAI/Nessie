import type { Pool } from 'pg'

import type { LearningCaptureEvidence } from './learning-record.js'

/** Bounded structural evidence only: never copy tool arguments or results into extraction. */
export const loadLearningCaptureEvidence = async (
  pool: Pick<Pool, 'query'>, runId: string,
  destination: { organizationId: string; teamId: string },
): Promise<LearningCaptureEvidence> => {
  const [tools, held] = await Promise.all([
    pool.query(`SELECT id::text, tool_name AS name, success AS succeeded FROM tool_calls
      WHERE run_id = $1::uuid AND parent_tool_call_id IS NULL ORDER BY started_at, id LIMIT 50`, [runId]),
    pool.query(`SELECT DISTINCT t.id::text, COALESCE(t.metadata->>'kind', 'knowledge') AS kind,
      left(COALESCE(t.metadata->'learning'->>'descriptor', t.content), 200) AS descriptor
      FROM thought_recalls r JOIN thoughts t ON t.id = r.thought_id
      WHERE r.run_id = $1::uuid AND t.organization_id = $2::uuid AND t.team_id = $3::uuid
        AND memory_thought_is_active(t) AND t.private_to_agent_id IS NULL
        -- Every possible filing target is inside this team. A restricted descriptor
        -- cannot enter extraction: message citations cannot erase what the model read.
        AND ((t.audience_type = 'team' AND t.audience_id = $3::uuid)
          OR (t.audience_type = 'organization' AND t.audience_id = $2::uuid))
        AND NOT EXISTS (SELECT 1 FROM thought_disclosure_sources ds WHERE ds.thought_id = t.id)
      ORDER BY t.id::text LIMIT 10`, [runId, destination.organizationId, destination.teamId]),
  ])
  return { runId, tools: tools.rows as LearningCaptureEvidence['tools'],
    existing: held.rows as LearningCaptureEvidence['existing'] }
}
