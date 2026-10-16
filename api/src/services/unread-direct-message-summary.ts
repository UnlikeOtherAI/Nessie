import { Prisma, type PrismaClient } from '@prisma/client'
import { buildAccessibleThreadWhere, messageReadStateJoins, unreadMessagePredicate } from '@nessie/team-admin'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { resolveMessageDisclosureReadModel } from './message-disclosure-read-model.js'

/** Count rooms with readable unread activity without loading a channel or message body. */
export const summarizeUnreadDirectMessages = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity; userId: string },
): Promise<{ unreadTotal: number }> => {
  const threads = await prisma.thread.findMany({
    where: { AND: [buildAccessibleThreadWhere(input), { channel: { type: 'dm', archivedAt: null } }] },
    select: { id: true },
  })
  if (threads.length === 0) return { unreadTotal: 0 }
  const scope = Prisma.sql`m.thread_id IN (${Prisma.join(threads.map((thread) => Prisma.sql`${thread.id}::uuid`))})
    AND m.deleted_at IS NULL AND m.user_id IS DISTINCT FROM ${input.userId}::uuid`
  const { readable } = await resolveMessageDisclosureReadModel(prisma, { ...input, scope })
  const [summary] = await prisma.$queryRaw<Array<{ unread_total: bigint }>>(Prisma.sql`
    SELECT COUNT(DISTINCT t.channel_id) AS unread_total FROM messages m
    JOIN threads t ON t.id = m.thread_id ${messageReadStateJoins(input.userId)}
    WHERE ${scope} AND ${readable} AND ${unreadMessagePredicate(input.userId)}
  `)
  return { unreadTotal: Number(summary?.unread_total ?? 0) }
}
