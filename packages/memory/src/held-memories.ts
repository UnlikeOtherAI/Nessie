import type { MemoryKind, ThoughtAudienceType } from '@nessie/schemas'

import { HELD_MEMORY_KIND_SQL, SAME_SUBJECT_SQL } from './consolidation-filing.js'
import { MAX_HELD_COMPARED, type HeldMemory } from './save-check.js'

type Queryable = { query: (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[] }> }

export type StoredHeldMemory = HeldMemory & { createdAt: Date; metadata: Record<string, unknown> }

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
 * Nearest first by the stored embedding; without one, newest first. With `id`,
 * that one memory of any kind, if it is held there.
 */
export const loadHeldMemories = async (
  db: Queryable,
  input: {
    audienceId: string
    audienceType: Extract<ThoughtAudienceType, 'channel' | 'user'>
    channelId: string
    embedding: readonly number[] | null
    embeddingModel: string
    organizationId: string
    /** Who the proposed memory is about, when it is about a person. */
    subjectUserId: string | null
    teamId: string
    limit?: number
  } & ({ kind: MemoryKind; id?: undefined } | { id: string; kind?: undefined }),
): Promise<StoredHeldMemory[]> => {
  const { rows } = await db.query(
    `SELECT t.id::text AS id, t.content, t.created_at AS "createdAt", COALESCE(t.metadata, '{}'::jsonb) AS metadata
     FROM thoughts t
     WHERE t.organization_id = $1::uuid AND t.team_id = $2::uuid AND t.deleted_at IS NULL
       AND t.audience_type = $3::"ThoughtAudienceType" AND t.audience_id = $4::uuid
       AND t.channel_id = $7::uuid
       AND t.private_to_agent_id IS NULL
       AND t.metadata->>'memory_origin' = ANY($5::text[])
       AND ($6::text IS NULL OR ${HELD_MEMORY_KIND_SQL('t')} = $6)
       AND ($11::text IS NULL OR t.id::text = $11)
       AND ${SAME_SUBJECT_SQL('t', '$12')}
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
      input.kind ?? null, input.channelId, input.embedding?.length ? `[${input.embedding.join(',')}]` : null,
      input.embeddingModel, input.limit ?? MAX_HELD_COMPARED, input.id ?? null, input.subjectUserId],
  )
  return rows as StoredHeldMemory[]
}

/** A memory is asked for again because a reply went without it: counted over the last month. */
const ASKED_AGAIN_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000

type AskedAgain = { at: string; cause: string; message_id: string }

const askedAgainOf = (metadata: Record<string, unknown>, since: number): AskedAgain[] => {
  const held = metadata['asked_again']
  return (Array.isArray(held) ? held as AskedAgain[] : []).filter((entry) => Date.parse(entry.at) > since)
}

/**
 * Somebody said a held memory again. It counts as their newest word, so it is
 * read before older ones (`findExplicitPersonalThoughtCandidates`), and when a
 * reply before went without it, that is kept once for each message that says
 * so: a retried job counts nothing twice. Null when the memory was forgotten
 * or replaced meanwhile. Inside the caller's transaction, whose lock holds
 * Forget off until it commits.
 */
export const restateMemory = async (
  db: Queryable,
  input: { askedAgain?: { cause: string; messageId: string } | null; now?: Date; runId: string; thoughtId: string },
): Promise<{ recorded: boolean; timesAskedAgain: number } | null> => {
  const { rows } = await db.query(
    'SELECT metadata FROM thoughts WHERE id = $1::uuid AND deleted_at IS NULL FOR UPDATE', [input.thoughtId])
  const row = rows[0] as { metadata: Record<string, unknown> | null } | undefined
  if (!row) return null
  const metadata = row.metadata ?? {}
  const now = input.now ?? new Date()
  const { askedAgain, runId } = input
  const before = askedAgainOf(metadata, now.getTime() - ASKED_AGAIN_WINDOW_MS)
  const recorded = Boolean(askedAgain) && !before.some((entry) => entry.message_id === askedAgain?.messageId)
  const after = askedAgain && recorded
    ? [...before, { at: now.toISOString(), cause: askedAgain.cause, message_id: askedAgain.messageId }] : before
  const repeated = metadata['source_run_id'] !== runId && metadata['last_repeated_run_id'] !== runId
  await db.query(
    `UPDATE thoughts
     SET metadata = COALESCE(metadata, '{}'::jsonb)
           || jsonb_build_object('restated_at', now()::timestamp::text) || $2::jsonb,
         updated_at = now()
     WHERE id = $1::uuid`,
    [input.thoughtId, JSON.stringify({
      ...(after.length > 0 ? { asked_again: after } : {}),
      ...(repeated ? { last_repeated_run_id: runId, repeat_count: Number(metadata['repeat_count'] ?? 1) + 1 } : {}),
    })],
  )
  return { recorded, timesAskedAgain: after.length }
}
