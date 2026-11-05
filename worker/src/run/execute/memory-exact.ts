import type { AccessibleScopes, SearchResult } from '@nessie/memory'

/** Exact lookup shares recall's scope, team and lineage checks; it does no embedding or ranking. */
export const exactMemoryCandidate = async (
  db: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  input: { id: string; organizationId: string; agentId: string; scopes: AccessibleScopes },
): Promise<SearchResult[]> => {
  const result = await db.query(`SELECT t.id::text AS id, t.content, t.owner_type AS "ownerType", t.visibility,
      t.importance, t.metadata, t.memory_type AS "memoryType", 1::float AS similarity, t.created_at::text AS "createdAt",
      1 AS "rankPosition", 'lexical' AS "retrievalMode"
    FROM thoughts t
    WHERE (t.id::text = $1 OR t.metadata->>'remember_revision_id' = $1)
      AND t.organization_id = $2::uuid AND t.deleted_at IS NULL
      AND (t.private_to_agent_id IS NULL OR t.private_to_agent_id = $3::uuid)
      AND EXISTS (SELECT 1 FROM unnest($4::text[], $5::uuid[]) AS scope(kind, id)
        WHERE t.audience_type::text = scope.kind AND t.audience_id = scope.id)
    LIMIT 1`, [input.id, input.organizationId, input.agentId, input.scopes.audienceTypes, input.scopes.audienceIds])
  return result.rows as SearchResult[]
}
