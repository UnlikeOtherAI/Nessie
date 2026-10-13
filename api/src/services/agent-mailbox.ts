import { Prisma, type PrismaClient } from '@prisma/client'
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
  snippet: string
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

  // Each folder derives its summary and ordering from its own messages. Spam
  // in a mixed conversation must not change the Inbox's subject or bump it.
  const where: Prisma.EmailConversationWhereInput = {
    mailboxId: input.mailboxId,
    messages: { some: messageWhere },
  }
  const folder = input.filter === 'spam' ? Prisma.sql`m.folder = 'spam'` : Prisma.sql`m.folder <> 'spam'`
  const direction = input.filter === 'inbox' ? Prisma.sql`AND m.direction = 'inbound'`
    : input.filter === 'sent' ? Prisma.sql`AND m.direction = 'outbound'` : Prisma.empty
  const boundary = cursor ? Prisma.sql`AND (latest.occurred_at < ${cursor.createdAt}
    OR (latest.occurred_at = ${cursor.createdAt} AND c.id::text < ${cursor.id}))` : Prisma.empty
  const rows = await prisma.$queryRaw<ConversationRow[]>(Prisma.sql`
    SELECT c.id, c.thread_id AS "threadId", latest.subject, latest.snippet,
      latest.occurred_at AS "lastMessageAt", latest.occurred_at AS "createdAt",
      latest.message_count::int AS "messageCount",
      jsonb_build_array(latest.from_address) || latest.to_addresses || latest.cc_addresses AS participants
    FROM email_conversations c
    JOIN LATERAL (
      SELECT m.subject, m.snippet, m.occurred_at, m.from_address, m.to_addresses, m.cc_addresses,
        count(*) OVER () AS message_count
      FROM email_messages m WHERE m.conversation_id = c.id AND m.deleted_at IS NULL AND ${folder} ${direction}
      ORDER BY m.occurred_at DESC, m.id DESC LIMIT 1
    ) latest ON true
    WHERE c.mailbox_id = ${input.mailboxId}::uuid ${boundary}
    ORDER BY latest.occurred_at DESC, c.id DESC LIMIT ${input.limit + 1}
  `)

  const page = buildPage<ConversationRow & { createdAt: Date }>({
    hasCursor: Boolean(cursor),
    limit: input.limit,
    rows,
    total: await prisma.emailConversation.count({ where }),
  })

  const conversationIds = page.data.map((row) => row.id)
  const [bounced, pendingApprovals] = await Promise.all([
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
      participants: [...new Set(asStringList(row.participants))],
      snippet: row.snippet,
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
