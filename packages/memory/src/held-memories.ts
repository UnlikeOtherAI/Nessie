import type { MemoryKind, ThoughtAudienceType } from '@nessie/schemas'

import { HELD_MEMORY_KIND_SQL, NOT_SUPPRESSED_SQL, SAME_SUBJECT_SQL } from './held-memory-sql.js'
import { MAX_HELD_COMPARED, type HeldMemory } from './save-check.js'

type Queryable = { query: (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[] }> }

export type StoredHeldMemory = HeldMemory & { createdAt: Date; kind: MemoryKind; metadata: Record<string, unknown> }

/**
 * The memories a proposed one is compared with before it is saved: the same
 * kind, held where it would go, for everyone it would reach, and never about
 * somebody else. A memory that reaches fewer people or fewer places is never
 * "already there", so a person's explicit preference, which belongs to one
 * agent, is not offered to a write any agent of theirs may recall, what a
 * person is remembered by in one conversation is not offered to another, and
 * one with a source in another private conversation is not offered at all.
 * Keyed card slots and learned documents have their own replacement rules and
 * stay out.
 *
 * Nearest first by the stored embedding; without one, newest first. A `named`
 * memory held there comes before them, whatever its kind.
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
    /** The id of the memory the writer says the new one puts right. */
    named?: string | null
    organizationId: string
    /** Who the proposed memory is about: null for nobody, absent when the writer cannot tell. */
    subjectUserId?: string | null
    teamId: string
    limit?: number
  },
): Promise<StoredHeldMemory[]> => {
  const { rows } = await db.query(
    `SELECT t.id::text AS id, t.content, t.created_at AS "createdAt", COALESCE(t.metadata, '{}'::jsonb) AS metadata,
       ${HELD_MEMORY_KIND_SQL('t')} AS kind
     FROM thoughts t
     WHERE t.organization_id = $1::uuid AND t.team_id = $2::uuid AND t.deleted_at IS NULL
       AND t.audience_type = $3::"ThoughtAudienceType" AND t.audience_id = $4::uuid
       AND t.channel_id = $7::uuid
       AND t.private_to_agent_id IS NULL
       AND t.metadata->>'memory_origin' = ANY($5::text[])
       AND (${HELD_MEMORY_KIND_SQL('t')} = $6 OR t.id::text = $11::text)
       AND ${SAME_SUBJECT_SQL('t', '$12')}
       AND NOT t.metadata ?| ARRAY['learning', 'card_slot']
       AND ${NOT_SUPPRESSED_SQL('t')}
       AND NOT EXISTS (SELECT 1 FROM thought_disclosure_sources source
         WHERE source.thought_id = t.id AND source.source_channel_id <> $7::uuid)
     ORDER BY t.id::text IS NOT DISTINCT FROM $11::text DESC,
       CASE WHEN t.embedding_model = $9 THEN t.embedding <=> $8::vector END ASC NULLS LAST, t.created_at DESC, t.id
     LIMIT $10`,
    [input.organizationId, input.teamId, input.audienceType, input.audienceId,
      input.audienceType === 'channel' ? ['agent_memory_save', 'post_run_consolidation'] : ['post_run_consolidation'],
      input.kind, input.channelId, input.embedding?.length ? `[${input.embedding.join(',')}]` : null,
      input.embeddingModel, input.limit ?? MAX_HELD_COMPARED, input.named ?? null,
      input.subjectUserId === undefined ? null : input.subjectUserId ?? ''],
  )
  return rows as StoredHeldMemory[]
}

/**
 * Somebody said a held memory again: it counts as their newest word, so it is
 * read before older ones (`findExplicitPersonalThoughtCandidates`). False when
 * it was forgotten or replaced meanwhile. Inside the caller's transaction,
 * whose lock holds **Forget** off until it commits.
 */
export const restateMemory = async (db: Queryable, input: { runId: string; thoughtId: string }): Promise<boolean> =>
  (await db.query(
    `UPDATE thoughts
     SET metadata = COALESCE(metadata, '{}'::jsonb)
           || jsonb_build_object('restated_at', now()::timestamp::text)
           -- The run that saved it, or said it again already, is counted once.
           || CASE WHEN metadata->>'source_run_id' IS DISTINCT FROM $2::text
                AND metadata->>'last_repeated_run_id' IS DISTINCT FROM $2::text
              THEN jsonb_build_object('last_repeated_run_id', $2::text,
                'repeat_count', COALESCE((metadata->>'repeat_count')::int, 1) + 1)
              ELSE '{}'::jsonb END,
         updated_at = now()
     WHERE id = $1::uuid AND deleted_at IS NULL
     RETURNING id`,
    [input.thoughtId, input.runId],
  )).rows.length > 0
