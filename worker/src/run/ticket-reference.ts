import type { PrismaClient } from '@prisma/client'
import { readTicketReference, ticketWorkThreadRefOf } from '@nessie/schemas'

/** Old ticket references may already have ordinary orchestration or execution jobs. */
export const ticketReferenceNeedsWorkKickoff = async (prisma: PrismaClient, metadata: unknown, threadId: string) => {
  if (!readTicketReference(metadata)) return false
  const thread = await prisma.thread.findUnique({ where: { id: threadId },
    select: { metadata: true, _count: { select: { ticketWork: true } } } })
  return !thread || thread._count.ticketWork > 0 || Boolean(ticketWorkThreadRefOf(thread.metadata))
}

/** The validated selection can be longer than the translated message shown in chat. */
export const ticketReferenceNote = (metadata: unknown, content: string): string | null => {
  const reference = readTicketReference(metadata)
  return reference && !reference.taskIds.every(id => content.includes(id))
    ? `Ticket selection (${reference.action}): ${reference.taskIds.join(', ')}` : null
}
