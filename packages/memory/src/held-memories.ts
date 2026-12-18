import type { MemoryKind, ThoughtAudienceType } from '@nessie/schemas'

import { HELD_MEMORY_KIND_SQL } from './consolidation-filing.js'
import { MAX_HELD_COMPARED, type HeldMemory } from './save-check.js'

type Queryable = { query: (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[] }> }

/**
 * The memories a proposed one is compared with before it is saved: the same
 * kind, held where it would go and for everyone it would reach. A memory that
 * reaches fewer people or fewer places is never "already there", so a person's
 * explicit preference, which belongs to one agent, is not offered to a write
 * any agent of theirs may recall, and one with a source in another private
 * conversation is not offered at all. Keyed card slots and learned documents
 * have their own replacement rules and stay out.
 *
 * Nearest first by the stored embedding; without one, newest first.
 */
export const loadHeldMemories = async (
  db: Queryable,
  input: {
    audienceId: string
    audienceType: Extract<ThoughtAudienceType, 'channel' | 'user'>
    channelId: string
    embedding: readonly number[] | null
    embeddingModel: string
    kind: MemoryKind
    organizationId: string
    teamId: string
    limit?: number
  },
): Promise<(HeldMemory & { createdAt: Date })[]> => {
  const { rows } = await db.query(
    `SELECT t.id::text AS id, t.content, t.created_at AS "createdAt"
     FROM thoughts t
     WHERE t.organization_id = $1::uuid AND t.team_id = $2::uuid AND t.deleted_at IS NULL
       AND t.audience_type = $3::"ThoughtAudienceType" AND t.audience_id = $4::uuid
       AND t.private_to_agent_id IS NULL
       AND t.metadata->>'memory_origin' = ANY($5::text[])
       AND ${HELD_MEMORY_KIND_SQL('t')} = $6
       AND NOT t.metadata ?| ARRAY['learning', 'card_slot', 'remember_pending_failure']
       AND t.metadata->>'suppressed' IS DISTINCT FROM 'true'
       AND t.metadata->>'suppressionState' IS DISTINCT FROM 'suppressed'
       AND NOT EXISTS (SELECT 1 FROM thought_disclosure_sources source
         WHERE source.thought_id = t.id AND source.source_channel_id <> $7::uuid)
     ORDER BY CASE WHEN t.embedding_model = $9 THEN t.embedding <=> $8::vector END ASC NULLS LAST,
       t.created_at DESC, t.id
     LIMIT $10`,
    [input.organizationId, input.teamId, input.audienceType, input.audienceId,
      input.audienceType === 'channel' ? ['agent_memory_save', 'post_run_consolidation'] : ['post_run_consolidation'],
      input.kind, input.channelId, input.embedding?.length ? `[${input.embedding.join(',')}]` : null,
      input.embeddingModel, input.limit ?? MAX_HELD_COMPARED],
  )
  return rows as (HeldMemory & { createdAt: Date })[]
}

/**
 * Somebody said a held memory again. It counts as their newest word, so it is
 * read before older ones (`findExplicitPersonalThoughtCandidates`), and a
 * repeat they had to make because a reply went without it is counted. Once per
 * run. Returns how often they have had to ask again, 0 for a run already counted.
 */
export const restateMemory = async (
  db: Queryable,
  input: { askedAgain: boolean; runId: string; thoughtId: string },
): Promise<number> => {
  const { rows } = await db.query(
    `UPDATE thoughts
     SET metadata = metadata || jsonb_build_object(
           'restated_at', now()::timestamp::text,
           'last_repeated_run_id', $2::text,
           'repeat_count', COALESCE((metadata->>'repeat_count')::int, 1) + 1,
           'asked_again_count', COALESCE((metadata->>'asked_again_count')::int, 0) + $3::int),
         updated_at = now()
     WHERE id = $1::uuid AND deleted_at IS NULL
       AND metadata->>'source_run_id' IS DISTINCT FROM $2::text
       AND metadata->>'last_repeated_run_id' IS DISTINCT FROM $2::text
     RETURNING (metadata->>'asked_again_count')::int AS asked`,
    [input.thoughtId, input.runId, input.askedAgain ? 1 : 0],
  )
  return (rows[0] as { asked: number } | undefined)?.asked ?? 0
}
