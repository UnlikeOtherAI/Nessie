import type { PoolClient } from 'pg'

export type PrivateConversationSource = {
  sourceAuthorUserId: string | null
  sourceChannelId: string
}

export type ThoughtDisclosureSource = PrivateConversationSource & {
  thoughtId: string
}

export type ThoughtDisclosureLineage = {
  audienceId: string | null
  audienceType: string | null
  sources: PrivateConversationSource[]
  thoughtId: string
}

// Process-local loader identity: serialization, replay and a caller-shaped DTO cannot mint this proof.
const ownedOrphanLineages = new WeakMap<ThoughtDisclosureLineage, { userId: string; signature: string }>()
const lineageSignature = (lineage: ThoughtDisclosureLineage): string => JSON.stringify([
  lineage.thoughtId, lineage.audienceType, lineage.audienceId,
  lineage.sources.map(source => [source.sourceChannelId, source.sourceAuthorUserId]).sort(),
])

export const isOwnedOrphanMemoryLineage = (
  lineage: ThoughtDisclosureLineage,
  requesterUserId: string,
): boolean => {
  const proof = ownedOrphanLineages.get(lineage)
  return proof?.userId === requesterUserId && proof.signature === lineageSignature(lineage)
}

type Queryable = {
  query: (
    sql: string,
    values?: readonly unknown[],
  ) => Promise<{ rows: unknown[] }>
}

const sourceKey = (source: PrivateConversationSource): string =>
  `${source.sourceChannelId}:${source.sourceAuthorUserId ?? 'unknown'}`

export const uniquePrivateConversationSources = (
  sources: readonly PrivateConversationSource[],
): PrivateConversationSource[] => {
  const unique = new Map<string, PrivateConversationSource>()
  for (const source of sources) {
    if (!source.sourceChannelId) continue
    const key = sourceKey(source)
    if (!unique.has(key)) unique.set(key, source)
  }
  return [...unique.values()]
}

export const insertThoughtDisclosureSources = async (
  client: PoolClient,
  input: {
    organizationId: string
    sources: readonly PrivateConversationSource[]
    thoughtId: string
  },
): Promise<void> => {
  const sources = uniquePrivateConversationSources(input.sources)
  for (const source of sources) {
    await client.query(
      `INSERT INTO thought_disclosure_sources (
        id, thought_id, organization_id, source_channel_id, source_author_user_id, created_at
      )
      SELECT gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid, now()
      WHERE NOT EXISTS (
        SELECT 1
        FROM thought_disclosure_sources
        WHERE thought_id = $1::uuid
          AND source_channel_id = $3::uuid
          AND source_author_user_id IS NOT DISTINCT FROM $4::uuid
      )`,
      [
        input.thoughtId,
        input.organizationId,
        source.sourceChannelId,
        source.sourceAuthorUserId,
      ],
    )
  }
}

export const loadThoughtDisclosureSources = async (
  db: Queryable,
  thoughtIds: readonly string[],
): Promise<ThoughtDisclosureSource[]> => {
  if (thoughtIds.length === 0) return []
  const result = await db.query(
    `SELECT
       thought_id AS "thoughtId",
       source_channel_id AS "sourceChannelId",
       source_author_user_id AS "sourceAuthorUserId"
     FROM thought_disclosure_sources
     WHERE thought_id = ANY($1::uuid[])`,
    [[...thoughtIds]],
  )
  return result.rows as ThoughtDisclosureSource[]
}

type LineageRow = ThoughtDisclosureSource & {
  audienceId: string | null
  audienceType: string | null
  ownerId: string
  ownerType: string
  sourcePresent: boolean
  userId: string | null
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The one person a memory was learned with, when that is known: the person a
 * personal memory is for, else the single known author of the private
 * conversation it came from, else the person who owns it. Several authors, an
 * unknown author or an agent owner is not one person.
 */
const learnedWithUserId = (
  row: Pick<LineageRow, 'ownerId' | 'ownerType' | 'userId'>,
  sources: readonly PrivateConversationSource[],
): string | null => {
  if (row.userId) return row.userId
  const authors = new Set(sources.map((source) => source.sourceAuthorUserId))
  if (authors.size === 1 && !authors.has(null)) return [...authors][0] ?? null
  if (authors.size === 0 && row.ownerType === 'user' && UUID_PATTERN.test(row.ownerId)) return row.ownerId
  return null
}

/**
 * Each thought's lineage as recall admits it: the audience it records, and
 * every private conversation it was captured from.
 *
 * Unknown means private (docs/standards/disclosure-boundaries.md, rule 5). A
 * thought whose recorded source is gone — its channel or project deleted, its
 * team removed — or was never recorded is filed under the one person it was
 * learned with (`user:<id>`), so only that person's own recall can reach it.
 * With no such person its audience stays null, and recall admits it to nobody
 * (`retainThoughtsWithLineage`). This used to fall the other way: the search
 * resolved a missing audience from the thought's visibility, as far up as the
 * organisation, and a deleted room's memories stayed recallable by everyone
 * who had been in it.
 */
export const loadThoughtDisclosureLineage = async (
  db: Queryable,
  thoughtIds: readonly string[],
): Promise<ThoughtDisclosureLineage[]> => {
  if (thoughtIds.length === 0) return []
  const result = await db.query(
    `SELECT
       t.id AS "thoughtId",
       t.audience_type::text AS "audienceType",
       t.audience_id AS "audienceId",
       t.user_id AS "userId",
       t.owner_type::text AS "ownerType",
       t.owner_id AS "ownerId",
       CASE t.audience_type::text
         WHEN 'channel' THEN EXISTS (
           SELECT 1 FROM channels c WHERE c.id = t.audience_id AND c.deleted_at IS NULL)
         WHEN 'project' THEN EXISTS (
           SELECT 1 FROM projects p WHERE p.id = t.audience_id AND p.deleted_at IS NULL)
         WHEN 'team' THEN EXISTS (SELECT 1 FROM teams tm WHERE tm.id = t.audience_id)
         WHEN 'organization' THEN t.audience_id = t.organization_id
         WHEN 'user' THEN t.audience_id IS NOT NULL
         ELSE false
       END AS "sourcePresent",
       tds.source_channel_id AS "sourceChannelId",
       tds.source_author_user_id AS "sourceAuthorUserId"
     FROM thoughts t
     LEFT JOIN thought_disclosure_sources tds ON tds.thought_id = t.id
     WHERE t.id = ANY($1::uuid[])`,
    [[...thoughtIds]],
  )
  const rows = new Map<string, LineageRow>()
  const sources = new Map<string, PrivateConversationSource[]>()
  for (const row of result.rows as LineageRow[]) {
    if (!rows.has(row.thoughtId)) rows.set(row.thoughtId, row)
    const list = sources.get(row.thoughtId) ?? []
    if (row.sourceChannelId) {
      list.push({ sourceAuthorUserId: row.sourceAuthorUserId, sourceChannelId: row.sourceChannelId })
    }
    sources.set(row.thoughtId, list)
  }
  return [...rows.values()].map((row) => {
    const thoughtSources = sources.get(row.thoughtId) ?? []
    if (row.audienceType && row.audienceId && row.sourcePresent) {
      return {
        audienceId: row.audienceId,
        audienceType: row.audienceType,
        sources: thoughtSources,
        thoughtId: row.thoughtId,
      }
    }
    const person = learnedWithUserId(row, thoughtSources)
    const lineage: ThoughtDisclosureLineage = {
      audienceId: person,
      audienceType: person ? 'user' : null,
      sources: thoughtSources,
      thoughtId: row.thoughtId,
    }
    if (person && row.audienceType === 'channel' && row.audienceId && thoughtSources.length > 0
      && thoughtSources.every(source => source.sourceAuthorUserId === person
        && source.sourceChannelId === row.audienceId)) {
      ownedOrphanLineages.set(lineage, { userId: person, signature: lineageSignature(lineage) })
    }
    return lineage
  })
}
