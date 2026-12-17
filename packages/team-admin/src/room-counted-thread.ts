import { Prisma } from '@prisma/client'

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

/**
 * The thread `t` is a workspace: `threads.work_kind`, or a ticket or subject
 * row that owns it — the same markers `notWorkspaceThreadWhere` and
 * `ordinaryConversationRefusal` read.
 */
const workspaceThreadSql = (t: Prisma.Sql): Prisma.Sql => Prisma.sql`(
  ${t}.work_kind IS NOT NULL
  OR EXISTS (SELECT 1 FROM agent_ticket_work w WHERE w.thread_id = ${t}.id)
  OR EXISTS (SELECT 1 FROM agent_trigger_subject_threads s WHERE s.thread_id = ${t}.id)
)`

/**
 * The channel `channelId` is an agent's DM with one person, read structurally:
 * a keyed DM of a project with exactly one member and exactly one bound agent.
 * `loadAgentDirectRoom` is the full answer for one room (it also proves the key
 * names that person); this is its form for a count over many rooms, and the two
 * agree on every room the bootstrap writes
 * (`test/room-counted-thread-db.test.ts`).
 */
const agentDirectRoomSql = (channelId: Prisma.Sql): Prisma.Sql => Prisma.sql`EXISTS (
  SELECT 1 FROM channels dm
  WHERE dm.id = ${channelId}
    AND dm.dm_key IS NOT NULL
    AND dm.project_id IS NOT NULL
    AND (SELECT COUNT(*) FROM channel_members only_member WHERE only_member.channel_id = dm.id) = 1
    AND (SELECT COUNT(DISTINCT only_agent.agent_id) FROM agent_bindings only_agent
      WHERE only_agent.channel_id = dm.id) = 1
)`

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
