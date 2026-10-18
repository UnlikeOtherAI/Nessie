import type { PrismaClient } from '@prisma/client'

/**
 * How many attachments each of these messages carries.
 *
 * One grouped query per page — the feed previously mounted an attachment fetch
 * per rendered row, so a 200-message channel issued 200 requests to learn that
 * 199 of them had nothing. `Attachment.messageId` is deliberately a bare
 * indexed column with no FK relation (adding one would change delete
 * semantics), so this groups by that column rather than using an include.
 */
export const loadAttachmentCounts = async (
  prisma: PrismaClient,
  messageIds: string[],
): Promise<Map<string, number>> => {
  if (messageIds.length === 0) {
    return new Map()
  }
  const rows = await prisma.attachment.groupBy({
    by: ['messageId'],
    where: { messageId: { in: messageIds } },
    _count: { _all: true },
  })
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (row.messageId) {
      counts.set(row.messageId, row._count._all)
    }
  }
  return counts
}

