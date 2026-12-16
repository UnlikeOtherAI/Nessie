import type { PrismaClient } from '@prisma/client'

type Link = { conversationId: string; reportMessageId: string | null }

/** Called within a reader's conversation scope. A withdrawn inbound message
 * no longer establishes a link, even when the rest of its conversation does. */
export const currentTicketSources = async (prisma: PrismaClient, organizationId: string,
  teamId: string | undefined | null, links: Link[]) => {
  const ids = links.flatMap(link => link.reportMessageId ?? [])
  const reports = ids.length && teamId ? await prisma.commsMessage.findMany({
    where: { id: { in: ids }, kind: 'inbound', providerDeletedAt: null,
      stream: { endpoint: { organizationId, teamId, status: 'active' } } },
    select: { id: true, conversationId: true, stream: { select: {
      endpoint: { select: { label: true } }, conversations: { select: { conversationId: true } },
    } } },
  }) : []
  const byId = new Map(reports.map(report => [report.id, report]))
  const channel = (link: Link) => {
    const report = link.reportMessageId && byId.get(link.reportMessageId)
    if (!report || report.conversationId !== link.conversationId
      || !report.stream?.conversations.some(row => row.conversationId === link.conversationId)) return null
    return report.stream.endpoint.label
  }
  return { channel, current: (link: Link) => link.reportMessageId === null || channel(link) !== null }
}
