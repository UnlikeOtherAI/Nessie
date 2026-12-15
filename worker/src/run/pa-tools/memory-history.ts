import type { Pool } from 'pg'

/**
 * The versions a memory replaced, newest first, for a person who asks how
 * something used to be (docs/standards/agent-memories.md → "Replaced
 * memories"). A replaced thought is retired from every automatic read and
 * names its successor in `superseded_by`; this walks those links backwards.
 * `read` decides each one through recall's own gate, so an earlier version is
 * shown only where the current one could be, and never once forgotten.
 */

/** Earlier versions listed under one memory, at most. */
export const MAX_EARLIER_VERSIONS = 5

export type EarlierVersion = { id: string; content: string; learnedAt: string; replacedAt: string }

export const earlierVersions = async (
  pool: Pick<Pool, 'query'>,
  input: { organizationId: string; thoughtId: string },
  read: (thoughtId: string) => Promise<boolean>,
): Promise<EarlierVersion[]> => {
  const found: EarlierVersion[] = []
  const seen = new Set([input.thoughtId])
  let frontier = [input.thoughtId]
  while (frontier.length > 0 && found.length < MAX_EARLIER_VERSIONS) {
    const rows = (await pool.query(
      `SELECT id::text AS id, content, created_at::text AS "learnedAt", deleted_at::text AS "replacedAt"
       FROM thoughts
       WHERE organization_id = $1::uuid AND deleted_at IS NOT NULL AND metadata->>'superseded_by' = ANY($2::text[])
       ORDER BY deleted_at DESC, created_at DESC`,
      [input.organizationId, frontier],
    )).rows as EarlierVersion[]
    frontier = []
    for (const row of rows) {
      if (seen.has(row.id) || found.length >= MAX_EARLIER_VERSIONS) continue
      seen.add(row.id)
      // A version the gate refuses is not shown, and nothing it replaced is reached through it.
      if (!(await read(row.id))) continue
      found.push(row)
      frontier.push(row.id)
    }
  }
  return found
}
