import type { PrismaClient } from '@prisma/client'
import { StreamCardPreviewEventSchema, type StreamCardPreviewEvent } from '@nessie/schemas'

// The stream log already orders these transitions per thread. Read only the
// current execution's recent card calls, never a prior attempt's skeleton.
export const loadActiveCardPreviews = async (
  prisma: PrismaClient, threadId: string, runId: string, startedAt: Date | null) => {
  if (!startedAt) return { cardPreviews: [], cardPreviewWatermark: '0' }
  const rows = await prisma.threadStreamEvent.findMany({
    where: { threadId, createdAt: { gte: startedAt }, data: { path: ['runId'], equals: runId },
      OR: [{ eventName: { in: ['stream.start', 'stream.done'] } },
        { eventName: 'stream.thinking.tool', data: { path: ['content'], equals: '' } }] },
    orderBy: { id: 'desc' }, take: 64, select: { id: true, eventName: true, data: true },
  })
  const latest = new Map<string, StreamCardPreviewEvent>()
  for (const row of rows) {
    if (row.eventName !== 'stream.thinking.tool') break
    const event = StreamCardPreviewEventSchema.safeParse(row.data)
    if (event.success && !latest.has(event.data.cardId)) latest.set(event.data.cardId, event.data)
  }
  const open = [...latest.values()].reverse().filter((event) => event.preview.phase !== 'closed')
  const cardPreviewWatermark = rows[0]?.id.toString() ?? '0'
  if (!open.length) return { cardPreviews: [], cardPreviewWatermark }
  // A crash can land between the card transaction and the close notification.
  const posted = await prisma.agentCard.findMany({
    where: { threadId, runId, id: { in: open.map((event) => event.cardId) } }, select: { id: true },
  })
  const committed = new Set(posted.map((card) => card.id))
  return { cardPreviews: open.filter((event) => !committed.has(event.cardId)), cardPreviewWatermark }
}
