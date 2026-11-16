import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { listedChannelWhere, visibleUserAlertWhere } from '@nessie/db'
import { messageReadStateJoins, unreadMessagePredicate } from '@nessie/team-admin'

type UnreadMessageRow = { unread_count: bigint | number }

// The native badge is one total across Channels, Projects, and Knowledge. It
// deliberately reuses the same message-read and alert-visibility predicates
// as the app surfaces, so a lock-screen delivery never overwrites the icon
// with a partial subtotal. The rooms it counts are the rooms the channel list
// shows (`listedChannelWhere`, shared with the API's `buildChannelListWhere`):
// a deleted room, a dashboard's conversation and a Clients room never count.
export type PushBadgePrisma = Pick<PrismaClient, '$queryRaw' | 'channel' | 'userAlert'>

const unreadMessageCount = async (
  prisma: PushBadgePrisma,
  input: { organizationId: string; userId: string },
): Promise<number> => {
  const channels = await prisma.channel.findMany({
    where: listedChannelWhere(input.userId, input.organizationId),
    select: { id: true },
  })
  if (channels.length === 0) return 0
  const rows = await prisma.$queryRaw<UnreadMessageRow[]>(Prisma.sql`
    SELECT COUNT(m.id) AS unread_count
    FROM "messages" m
    JOIN "threads" t ON t.id = m.thread_id
    JOIN "channels" c ON c.id = t.channel_id
    JOIN "organizations" o ON o.id = c.organization_id AND o.external_org_id IS NULL
    ${messageReadStateJoins(input.userId)}
    WHERE c.id IN (${Prisma.join(channels.map((channel) => Prisma.sql`${channel.id}::uuid`))})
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
