import type { Prisma, PrismaClient } from '@prisma/client'
import { buildPage, decodeKeysetCursor, encodeKeysetCursor, type AgentMailboxRecord,
  type EmailConversationRecord, type EmailMessageRecord, type PaginationMeta } from '@nessie/schemas'
import { loadAgentMailbox, resolveMailboxDisplayName, type MailboxRecord } from '@nessie/team-admin'
import { resolveAgentMailboxAuthority, type MailboxViewer } from '@nessie/runtime'

export const presentMailbox = (mailbox: MailboxRecord): AgentMailboxRecord => ({
  address: mailbox.address, agentId: mailbox.agentId, channelId: mailbox.channelId,
  createdAt: mailbox.createdAt.toISOString(), displayName: mailbox.displayName, domain: mailbox.domain,
  id: mailbox.id, enabled: mailbox.enabled, canSend: mailbox.canSend, canManage: mailbox.canManage ?? false,
  sendPolicy: mailbox.sendPolicy as AgentMailboxRecord['sendPolicy'],
  status: mailbox.status as AgentMailboxRecord['status'], statusReason: mailbox.statusReason,
})

export const readableMailboxForAgent = async (
  prisma: PrismaClient, input: MailboxViewer,
): Promise<MailboxRecord | null> => {
  const authority = await resolveAgentMailboxAuthority(prisma, input)
  if (!authority.canRead) return null
  const mailbox = await loadAgentMailbox(prisma, { ...input, principalUserId: authority.principalUserId })
  return mailbox ? { ...mailbox, canManage: authority.canManage,
    displayName: await resolveMailboxDisplayName(prisma, { ...mailbox,
      organizationId: input.organizationId, uoaIdentity: input.uoaIdentity }) } : null
}
export const manageableMailboxForAgent = async (
  prisma: PrismaClient, input: MailboxViewer,
): Promise<MailboxRecord | null> => {
  const mailbox = await readableMailboxForAgent(prisma, input)
  return mailbox?.canManage ? mailbox : null
}

type ConversationRow = {
  id: string
  createdAt: Date
  subject: string
  participants: unknown
  threadId: string
  lastMessageAt: Date
  messageCount: number
}

const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

export const listMailboxConversations = async (
  prisma: PrismaClient,
  input: {
    mailboxId: string
    limit: number
    cursor?: string
    filter: 'all' | 'inbox' | 'sent' | 'spam'
  },
): Promise<{ items: EmailConversationRecord[]; pagination: PaginationMeta }> => {
  const cursor = decodeKeysetCursor(input.cursor)
  const messageWhere: Prisma.EmailMessageWhereInput = {
    deletedAt: null,
    folder: input.filter === 'spam' ? 'spam' : { not: 'spam' },
    ...(input.filter === 'inbox' ? { direction: 'inbound' } : {}),
    ...(input.filter === 'sent' ? { direction: 'outbound' } : {}),
  }

  // Inbox / Sent narrow to conversations that contain at least one message in
  // that direction — a reply thread legitimately appears under both.
  const where: Prisma.EmailConversationWhereInput = {
    mailboxId: input.mailboxId,
    ...(cursor ? { lastMessageAt: { lt: cursor.createdAt } } : {}),
    messages: { some: messageWhere },
  }

  const rows = await prisma.emailConversation.findMany({
    orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    select: {
      createdAt: true,
      id: true,
      lastMessageAt: true,
      messageCount: true,
      _count: { select: { messages: { where: messageWhere } } },
      participants: true,
      subject: true,
      threadId: true,
    },
    take: input.limit + 1,
    where,
  })

  const page = buildPage<ConversationRow & { createdAt: Date }>({
    hasCursor: Boolean(cursor),
    limit: input.limit,
    rows: rows.map((row) => ({ ...row, messageCount: row._count.messages, createdAt: row.lastMessageAt })),
    total: await prisma.emailConversation.count({ where: { ...where, lastMessageAt: undefined } }),
  })

  const conversationIds = page.data.map((row) => row.id)
  const [snippets, bounced, pendingApprovals] = await Promise.all([
    prisma.emailMessage.findMany({
      distinct: ['conversationId'],
      orderBy: { occurredAt: 'desc' },
      select: { conversationId: true, snippet: true },
      where: { ...messageWhere, conversationId: { in: conversationIds } },
    }),
    prisma.emailMessage.findMany({
      distinct: ['conversationId'],
      select: { conversationId: true },
      where: {
        ...messageWhere,
        conversationId: { in: conversationIds },
        deliveryState: { in: ['bounced', 'complained', 'delivery_unknown'] },
      },
    }),
    // Chips are DERIVED from live rows — never a second mutable copy of the
    // approval's own state on the conversation.
    prisma.approvalRequest.findMany({
      select: { run: { select: { thread: { select: { emailConversation: { select: { id: true } } } } } } },
      where: {
        run: { thread: { emailConversation: { id: { in: conversationIds } } } },
        status: 'pending',
      },
    }),
  ])

  const snippetByConversation = new Map(
    snippets.map((row) => [row.conversationId, row.snippet]),
  )
  const bouncedSet = new Set(bounced.map((row) => row.conversationId))
  const awaitingSet = new Set(
    pendingApprovals
      .map((row) => row.run?.thread?.emailConversation?.id)
      .filter((id): id is string => Boolean(id)),
  )

  return {
    items: page.data.map((row) => ({
      awaitingApproval: awaitingSet.has(row.id),
      hasBounce: bouncedSet.has(row.id),
      id: row.id,
      lastMessageAt: row.lastMessageAt.toISOString(),
      messageCount: row.messageCount,
      participants: asStringList(row.participants),
      snippet: snippetByConversation.get(row.id) ?? '',
      subject: row.subject,
      threadId: row.threadId,
    })),
    pagination: page.meta,
  }
}

export const listConversationMessages = async (
  prisma: PrismaClient,
  input: { conversationId: string; mailboxId: string; filter?: 'inbox' | 'sent' | 'spam' },
): Promise<EmailMessageRecord[] | null> => {
  // The mailbox gate alone is not enough: a conversation id is a global UUID,
  // so the pair is re-checked here and an unreadable one is shaped exactly like
  // an absent one at the route.
  const conversation = await prisma.emailConversation.findFirst({
    select: { id: true },
    where: { id: input.conversationId, mailboxId: input.mailboxId },
  })
  if (!conversation) return null

  const messages = await prisma.emailMessage.findMany({
    orderBy: { occurredAt: 'asc' },
    select: {
      ccAddresses: true,
      classification: true,
      folder: true,
      spamExpiresAt: true,
      deliveryState: true,
      direction: true,
      fromAddress: true,
      fromName: true,
      htmlBody: true,
      id: true,
      occurredAt: true,
      snippet: true,
      subject: true,
      textBody: true,
      toAddresses: true,
    },
    where: { conversationId: input.conversationId, deletedAt: null,
      folder: input.filter === 'spam' ? 'spam' : { not: 'spam' } },
  })

  const attachments = await prisma.attachment.findMany({
    select: { emailMessageId: true, filename: true, id: true, mime: true, sizeBytes: true },
    where: { emailMessageId: { in: messages.map((message) => message.id) } },
  })
  const byMessage = new Map<string, typeof attachments>()
  for (const attachment of attachments) {
    if (!attachment.emailMessageId) continue
    const list = byMessage.get(attachment.emailMessageId) ?? []
    list.push(attachment)
    byMessage.set(attachment.emailMessageId, list)
  }

  return messages.map((message) => ({
    attachments: (byMessage.get(message.id) ?? []).map((attachment) => ({
      filename: attachment.filename,
      id: attachment.id,
      mime: attachment.mime,
      // BigInt is serialized as a string at every API boundary.
      sizeBytes: attachment.sizeBytes.toString(),
    })),
    ccAddresses: asStringList(message.ccAddresses),
    classification: message.classification,
    folder: message.folder as EmailMessageRecord['folder'],
    spamExpiresAt: message.spamExpiresAt?.toISOString() ?? null,
    deliveryState: message.deliveryState,
    direction: message.direction,
    fromAddress: message.fromAddress,
    fromName: message.fromName,
    htmlBody: message.htmlBody,
    id: message.id,
    occurredAt: message.occurredAt.toISOString(),
    snippet: message.snippet,
    subject: message.subject,
    textBody: message.textBody,
    toAddresses: asStringList(message.toAddresses),
  }))
}

export { encodeKeysetCursor }
