import type { PrismaClient } from '@prisma/client'

/** Where one approval's card waits for one reader: the room, the thread and the card message. */
export type ApprovalCardLocation = {
  channelId: string
  channelLabel: string | null
  messageId: string
  rootMessageId: string | null
  threadId: string
}

const approvalIdOf = (metadata: unknown): string | null => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const gate = (metadata as Record<string, unknown>)['approvalGate']
  if (!gate || typeof gate !== 'object' || Array.isArray(gate)) return null
  const id = (gate as Record<string, unknown>)['approvalId']
  return typeof id === 'string' ? id : null
}

/**
 * The card each `approval_requested` row on a page should open, for its
 * reader. An approval's card is written into the room it was raised in and,
 * for an approver who cannot read that room, into their own Personal Assistant
 * conversation (`packages/team-admin/src/approval-card.ts`); the alert row
 * keeps only the originating room, which is null for a paired agent's request
 * and unreadable for that approver. So the bell asks which copy this reader
 * can open, by the rule the card writer used: a public room of the
 * organisation, or one they are a member of — their own copy first.
 *
 * Ids only. One query per page, bounded by the page's approvals.
 */
export const approvalCardLocationsFor = async (
  prisma: Pick<PrismaClient, 'message'>,
  input: { approvalIds: readonly string[]; organizationId: string; userId: string },
): Promise<Map<string, ApprovalCardLocation>> => {
  const approvalIds = [...new Set(input.approvalIds)]
  if (approvalIds.length === 0) return new Map()
  const cards = await prisma.message.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      metadata: true,
      rootMessageId: true,
      threadId: true,
      thread: {
        select: {
          channelId: true,
          channel: {
            select: {
              label: true,
              members: { select: { id: true }, take: 1, where: { userId: input.userId } },
            },
          },
        },
      },
    },
    where: {
      deletedAt: null,
      OR: approvalIds.map((approvalId) => ({ metadata: { equals: approvalId, path: ['approvalGate', 'approvalId'] } })),
      thread: {
        channel: {
          archivedAt: null,
          deletedAt: null,
          organizationId: input.organizationId,
          OR: [{ visibility: 'public' }, { members: { some: { userId: input.userId } } }],
        },
      },
    },
  })
  const found = new Map<string, ApprovalCardLocation>()
  const ownCopies = new Set<string>()
  for (const card of cards) {
    const approvalId = approvalIdOf(card.metadata)
    if (!approvalId || !approvalIds.includes(approvalId) || ownCopies.has(approvalId)) continue
    const own = card.thread.channel.members.length > 0
    if (found.has(approvalId) && !own) continue
    if (own) ownCopies.add(approvalId)
    found.set(approvalId, {
      channelId: card.thread.channelId,
      channelLabel: card.thread.channel.label,
      messageId: card.id,
      rootMessageId: card.rootMessageId,
      threadId: card.threadId,
    })
  }
  return found
}
