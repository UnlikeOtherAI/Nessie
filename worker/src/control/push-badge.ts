import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'
import {
  messageReadStateJoins, roomCountedThreadSql, unreadMessagePredicate,
} from '@nessie/team-admin/feed-visibility'

type UnreadMessageRow = { unread_count: bigint | number }

// The native badge is one total across Channels, Projects, and Knowledge. It
// deliberately reuses the same message-read and alert-visibility predicates
// as the app surfaces, so a lock-screen delivery never overwrites the icon
// with a partial subtotal. An agent DM's workspace threads are left out, as
// they are of the room's own badge (`roomCountedThreadSql`).
export type PushBadgePrisma = Pick<PrismaClient, '$queryRaw' | 'userAlert'>

const unreadMessageCount = async (
  prisma: PushBadgePrisma,
  input: { organizationId: string; userId: string },
): Promise<number> => {
  const rows = await prisma.$queryRaw<UnreadMessageRow[]>(Prisma.sql`
    SELECT COUNT(m.id) AS unread_count
    FROM "messages" m
    JOIN "threads" t ON t.id = m.thread_id
    JOIN "channels" c ON c.id = t.channel_id
    JOIN "organizations" o ON o.id = c.organization_id AND o.external_org_id IS NULL
    JOIN "channel_members" cm
      ON cm.channel_id = c.id
      AND cm.user_id = ${input.userId}::uuid
    ${messageReadStateJoins(input.userId)}
    WHERE c.organization_id = ${input.organizationId}::uuid
      AND c.archived_at IS NULL
      AND ${roomCountedThreadSql('t')}
      AND ${unreadMessagePredicate(input.userId)}
  `)
  const count = rows[0]?.unread_count ?? 0
  return typeof count === 'bigint' ? Number(count) : count
}

export const loadPushBadgeCount = async (
  prisma: PushBadgePrisma,
  input: { organizationId: string; userId: string },
): Promise<number> => {
  const [messages, attention] = await Promise.all([
    unreadMessageCount(prisma, input),
    prisma.userAlert.count({
      where: {
        ...visibleUserAlertWhere(input),
        kind: { in: ['task_assigned', 'knowledge_published'] },
        readAt: null,
      },
    }),
  ])
  return Math.max(0, Math.floor(messages + attention))
}
