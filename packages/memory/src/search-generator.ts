import {
  searchThoughtCandidates,
  type EntitySearchGenerator,
  type SearchHit,
  type ThoughtSearchRow,
} from '@nessie/retrieval'
import type { ThoughtAudienceType } from '@nessie/schemas'
import type { Pool } from 'pg'

type Queryable = Pick<Pool, 'query'>

const TITLE_MAX = 300

/** Who the found memories are for: the person searching, or the room they search from. */
export type MemorySearchReader = {
  outputAudienceType: ThoughtAudienceType
  outputAudienceId: string
}

const cardFor = (row: ThoughtSearchRow): SearchHit<'memory'> => ({
  card: {
    ref: { kind: 'memory', id: row.id },
    title: row.content.slice(0, TITLE_MAX),
    context: null,
    state: null,
    updatedAt: new Date(row.created_at).toISOString(),
    // A memory has no page of its own to open.
    destination: null,
    visual: null,
  },
  // The memory is its own title; nothing further is quoted.
  passage: null,
  exact: false,
  basis: { thoughtId: row.id },
})

/**
 * Memories in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md,
 * "Memory (T3)"). The same ranking as the Thoughts API — the
 * `match_thoughts_*` SQL fusion, unchanged — with the selected team and the
 * reader's audience admitted inside the query before its limit.
 *
 * A read and nothing else: the shared search cuts every kind to its page and
 * merges kinds after this returns, so the generator cannot know which of its
 * hits a person is shown. It therefore marks nothing accessed and logs no
 * recall; the Thoughts API, which returns exactly what it ranks, still does.
 * Exact ids are not matched: the ranking functions take none, so a visible, a
 * hidden and a missing memory id answer alike.
 */
export const createMemorySearchGenerator = (
  db: Queryable,
  reader: MemorySearchReader,
): EntitySearchGenerator<'memory'> => ({
  kind: 'memory',
  authority: 'local',
  usesQueryVector: true,
  search: async ({ viewer, query, take }) => {
    const rows = await searchThoughtCandidates({
      mode: query.mode === 'hybrid' ? 'hybrid' : 'lexical',
      query: query.text,
      // Null in hybrid mode keeps the lexical arm, as the Thoughts API does without a vector.
      queryEmbedding: query.mode === 'hybrid' ? query.embedding : null,
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      teamId: viewer.teamId,
      outputAudienceType: reader.outputAudienceType,
      outputAudienceId: reader.outputAudienceId,
      limit: take,
    }, db)
    return { state: 'searched', hits: rows.map(cardFor) }
  },
})
