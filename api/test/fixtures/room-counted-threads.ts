/**
 * A Prisma fake's answer to `loadRoomCountedThreadIds`: every thread asked
 * counts towards its room (none of these fixtures has an agent DM's workspace
 * thread). Null for any other statement, so the fake answers it.
 */
export const answerRoomCountedThreads = (query: { sql: string; values?: unknown[] }): Array<{ id: string }> | null =>
  query.sql.includes('SELECT t.id FROM threads t')
    ? (query.values ?? []).filter((value): value is string => typeof value === 'string').map((id) => ({ id }))
    : null
