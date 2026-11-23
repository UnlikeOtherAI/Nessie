import { Prisma, type PrismaClient } from '@prisma/client'
import { decodeKeysetCursor } from '@nessie/schemas'
import { agentMailSourceHash } from './agent-mail-source.js'

export type AgentMailConversationSummary = {
  id: string; threadId: string; subject: string; snippet: string; participants: unknown
  createdAt: Date; lastMessageAt: Date; messageCount: number
  sourceMessageId: string; sourceVersion: number; sourceHash: string
}

/**
 * Folder projection shared by the inbox and email_list. Callers must first
 * resolve their exact mailbox through the live reader gate. This query accepts
 * only that server-resolved mailbox id, never a caller-selected conversation.
 */
export const queryAgentMailConversations = async (
  prisma: PrismaClient,
  input: { mailboxId: string; limit: number; cursor?: string; filter: 'all' | 'inbox' | 'sent' | 'quarantine' | 'spam' },
): Promise<AgentMailConversationSummary[]> => {
  const cursor = decodeKeysetCursor(input.cursor)
  // Spam and Quarantine are held apart; every other view reads the correspondence itself.
  const folder = input.filter === 'spam' || input.filter === 'quarantine' ? Prisma.sql`m.folder = ${input.filter}`
    : Prisma.sql`m.folder IN ('inbox', 'sent')`
  const direction = input.filter === 'inbox' ? Prisma.sql`AND m.direction = 'inbound'`
    : input.filter === 'sent' ? Prisma.sql`AND m.direction = 'outbound'` : Prisma.empty
  const boundary = cursor ? Prisma.sql`AND (latest.occurred_at < ${cursor.createdAt}
    OR (latest.occurred_at = ${cursor.createdAt} AND c.id::text < ${cursor.id}))` : Prisma.empty
  type SourceRow = Omit<AgentMailConversationSummary, 'sourceHash'> & { sourceText: string }
  const rows = await prisma.$queryRaw<SourceRow[]>(Prisma.sql`
    SELECT c.id, c.thread_id AS "threadId", latest.subject, latest.snippet,
      latest.occurred_at AS "lastMessageAt", latest.occurred_at AS "createdAt",
      latest.message_count::int AS "messageCount", latest.id AS "sourceMessageId",
      latest.processing_version AS "sourceVersion", latest.text_body AS "sourceText",
      jsonb_build_array(latest.from_address) || latest.to_addresses || latest.cc_addresses AS participants
    FROM email_conversations c
    JOIN LATERAL (
      SELECT m.id, m.processing_version, m.text_body, m.subject, m.snippet,
        m.occurred_at, m.from_address, m.to_addresses, m.cc_addresses, count(*) OVER () AS message_count
      FROM email_messages m WHERE m.conversation_id = c.id AND m.deleted_at IS NULL AND ${folder} ${direction}
      ORDER BY m.occurred_at DESC, m.id DESC LIMIT 1
    ) latest ON true
    WHERE c.mailbox_id = ${input.mailboxId}::uuid ${boundary}
    ORDER BY latest.occurred_at DESC, c.id DESC LIMIT ${Math.min(Math.max(Math.trunc(input.limit), 1), 101)}
  `)
  return rows.map(({ sourceText, ...row }) => ({ ...row, sourceHash: agentMailSourceHash(row.subject, sourceText) }))
}
