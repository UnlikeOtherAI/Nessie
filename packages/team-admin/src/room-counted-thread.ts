import { Prisma } from '@prisma/client'

import { agentDirectRoomSql } from './agent-direct-room.js'

/**
 * What a room's own unread count, recency and badge are made of
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "One place
 * counts"): every thread of the room, except a workspace thread (ticket work,
 * document review, internal-event subject) in an agent's DM with one person.
 * Its news reaches the DM under the card it belongs to, so counting the
 * workspace too would count the same work twice, and its silent sweeps would
 * lift the DM. Shared rooms, group DMs and dashboard chats count every thread,
 * as before. Opening a workspace still reads and marks it on its own: this is
 * only about the room's totals.
 */

/** The thread `t` is a workspace: `threads.work_kind` (`notWorkspaceThreadWhere`). */
const workspaceThreadSql = (t: Prisma.Sql): Prisma.Sql => Prisma.sql`${t}.work_kind IS NOT NULL`

/** The thread aliased `alias` counts towards its room's totals. */
export const roomCountedThreadSql = (alias = 't'): Prisma.Sql => {
  const t = Prisma.raw(alias)
  return Prisma.sql`NOT (${workspaceThreadSql(t)} AND ${agentDirectRoomSql(Prisma.sql`${t}.channel_id`)})`
}

/** The ids among `threadIds` that count towards their room's totals. */
export const loadRoomCountedThreadIds = async (
  db: { $queryRaw: Prisma.TransactionClient['$queryRaw'] },
  threadIds: readonly string[],
): Promise<Set<string>> => {
  if (threadIds.length === 0) return new Set()
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT t.id FROM threads t
    WHERE t.id IN (${Prisma.join(threadIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND ${roomCountedThreadSql('t')}`)
  return new Set(rows.map((row) => row.id))
}
