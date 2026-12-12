import type { ThoughtAudienceType, ThoughtSearchMode } from '@nessie/schemas'
import type { Queryable } from './query.js'
import { toVectorLiteral } from './query.js'

// Thought retrieval ranking lives in the `match_thoughts_*` SQL functions:
// reciprocal-rank fusion (k=60) of a semantic and a lexical rank, scaled by
// bounded recency and outcome priors of at most 5% each. These helpers are the
// TypeScript invocation layer over those functions. ./fusion.ts fuses other
// content types in TypeScript and still adds recency to the score; it shares
// the rank constant with the SQL and not the recency term.

type SearchQuerySpec = {
  params: unknown[]
  sql: string
}

export type ThoughtSearchRow = {
  /** Actual cosine relevance, separate from the fused ranking score named similarity. */
  relevance_similarity?: number | null
  lexical_match?: boolean
  id: string
  content: string
  content_hash: string
  memory_type?: string
  owner_id: string
  owner_type: string
  organization_id: string
  project_id: string | null
  team_id: string | null
  channel_id: string | null
  thread_id: string | null
  visibility: string
  sensitivity_tier: string
  importance: number
  metadata: unknown
  created_at: string
  similarity: number
}

export type SearchThoughtCandidatesInput = {
  mode: ThoughtSearchMode
  query: string
  queryEmbedding: number[] | null
  organizationId: string
  userId: string
  outputAudienceType: ThoughtAudienceType
  outputAudienceId: string
  /**
   * The selected team, admitted inside the candidate set before any ranking or
   * limit (`scoped_thought_candidates_in_team`). Null admits nothing.
   */
  teamId: string | null
  threshold?: number
  limit?: number
}

export type SearchThoughtCandidatesInScopesInput = {
  query: string
  queryEmbedding: number[] | null
  organizationId: string
  audienceTypes: string[]
  audienceIds: string[]
  currentAudienceType: string
  currentAudienceId: string
  runningAgentId: string
  teamId: string | null
  threshold?: number
  limit?: number
}

const buildThoughtSearchQuery = (
  input: SearchThoughtCandidatesInput,
): SearchQuerySpec => {
  const threshold = input.threshold ?? 0.3
  const limit = input.limit ?? 10
  const embeddingStr = toVectorLiteral(input.queryEmbedding)

  if (input.mode === 'semantic') {
    return {
      params: [
        embeddingStr,
        input.organizationId,
        input.userId,
        input.outputAudienceType,
        input.outputAudienceId,
        threshold,
        limit,
        input.teamId,
      ],
      sql: 'SELECT * FROM match_thoughts_scoped($1::vector, $2::uuid, $3::uuid, $4::"ThoughtAudienceType", $5::uuid, '
        + '$6, $7, $8::uuid)',
    }
  }

  if (input.mode === 'lexical') {
    return {
      params: [
        input.query,
        input.organizationId,
        input.userId,
        input.outputAudienceType,
        input.outputAudienceId,
        threshold,
        limit,
        input.teamId,
      ],
      sql: 'SELECT * FROM match_thoughts_lexical($1, $2::uuid, $3::uuid, $4::"ThoughtAudienceType", $5::uuid, '
        + '$6, $7, $8::uuid)',
    }
  }

  return {
    params: [
      embeddingStr,
      input.query,
      input.organizationId,
      input.userId,
      input.outputAudienceType,
      input.outputAudienceId,
      threshold,
      limit,
      input.teamId,
    ],
    sql: 'SELECT * FROM match_thoughts_hybrid($1::vector, $2, $3::uuid, $4::uuid, $5::"ThoughtAudienceType", '
      + '$6::uuid, $7, $8, $9::uuid)',
  }
}

export const searchThoughtCandidates = async (
  input: SearchThoughtCandidatesInput,
  db: Queryable,
): Promise<ThoughtSearchRow[]> => {
  const searchQuery = buildThoughtSearchQuery(input)
  const results = await db.query(searchQuery.sql, searchQuery.params)

  return results.rows as ThoughtSearchRow[]
}

export const searchThoughtCandidatesInScopes = async (
  input: SearchThoughtCandidatesInScopesInput,
  db: Queryable,
): Promise<ThoughtSearchRow[]> => {
  const threshold = input.threshold ?? 0.3
  const limit = input.limit ?? 10
  const results = await db.query(
    `SELECT matched.*, t.memory_type, 1 - (t.embedding <=> $1::vector) AS relevance_similarity,
       t.search_vector @@ websearch_to_tsquery('english', $2) AS lexical_match
     FROM match_thoughts_in_scopes($1::vector, $2, $3::uuid, $4::text[], $5::uuid[],
       $6::"ThoughtAudienceType", $7::uuid, $8::uuid, $9, $10, $11::uuid) matched
     JOIN thoughts t ON t.id = matched.id
     -- The join does not keep the function's order, and recall keeps the first rows it is given.
     ORDER BY matched.similarity DESC, matched.created_at DESC`,
    [
      toVectorLiteral(input.queryEmbedding),
      input.query,
      input.organizationId,
      input.audienceTypes,
      input.audienceIds,
      input.currentAudienceType,
      input.currentAudienceId,
      input.runningAgentId,
      threshold,
      limit,
      input.teamId,
    ],
  )

  return results.rows as ThoughtSearchRow[]
}
