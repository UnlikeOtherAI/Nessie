import type { AccessibleScopes, SearchResult } from '@nessie/memory'

/**
 * Exact lookup shares recall's scope, team and lineage checks; it does no embedding or ranking.
 * `replaced` reads a version a newer memory replaced (`superseded_by`), never a forgotten one.
 */
export const exactMemoryCandidate = async (
  db: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  input: {
    id: string
    organizationId: string
    agentId: string
    scopes: AccessibleScopes
    replaced?: boolean
    recheckRunId?: string
  },
): Promise<SearchResult[]> => {
  const result = await db.query(`SELECT t.id::text AS id, t.content, t.owner_type AS "ownerType", t.visibility,
      t.importance, t.metadata, t.memory_type AS "memoryType", 1::float AS similarity, t.created_at::text AS "createdAt",
      1 AS "rankPosition", 'lexical' AS "retrievalMode"
    FROM thoughts t
    WHERE (t.id::text = $1 OR t.metadata->>'remember_revision_id' = $1)
      AND t.organization_id = $2::uuid
      AND ((NOT $6 AND t.deleted_at IS NULL) OR (
        t.deleted_at IS NOT NULL AND t.metadata ? 'superseded_by'
        AND COALESCE(t.metadata->>'remember_admission', '') <> 'forgotten'
        AND ($6 OR ($7::text IS NOT NULL AND EXISTS (
          SELECT 1 FROM thought_audit_logs a
          WHERE a.thought_id = t.id AND a.action = 'replaced' AND a.actor_type = 'agent'
            AND a.actor_id = $3::uuid::text AND a.diff->>'runId' = $7
            AND a.diff->>'nextId' = t.metadata->>'superseded_by' AND t.id::text = $1
        )))
      ))
      AND (t.private_to_agent_id IS NULL OR t.private_to_agent_id = $3::uuid)
      AND EXISTS (SELECT 1 FROM unnest($4::text[], $5::uuid[]) AS scope(kind, id)
        WHERE t.audience_type::text = scope.kind AND t.audience_id = scope.id)
    LIMIT 1`, [input.id, input.organizationId, input.agentId, input.scopes.audienceTypes, input.scopes.audienceIds,
    input.replaced === true, input.recheckRunId ?? null])
  return result.rows as SearchResult[]
}
