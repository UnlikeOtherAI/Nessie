import { Prisma, type PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { agentMailSourceHash } from './agent-mail-source.js'
import { canReadAgentMailbox, type MailboxViewer, type MailboxAuthorityDeps } from './agent-mailbox-access.js'

/** Shared mail retrieval. Every consumer supplies its live viewer; vectors never widen the mailbox. */
export const searchAgentMailboxMessages = async (
  prisma: PrismaClient,
  input: { mailboxId: string; viewer: Omit<MailboxViewer, 'agentId'>; query: string;
    embeddingModel?: string | null; queryEmbedding?: number[] | null; limit?: number },
  deps: MailboxAuthorityDeps & { authorize?: () => Promise<boolean> } = {},
) => {
  const authorize = deps.authorize ?? (() => canReadAgentMailbox(prisma, { ...input.viewer,
    mailboxId: input.mailboxId }, deps))
  const query = input.query.trim().slice(0, 500)
  if (!query || !await authorize()) return []
  const embedding = input.queryEmbedding
  const vector = embedding && embedding.length === EMBEDDING_DIMENSIONS && embedding.every(Number.isFinite)
    ? `[${embedding.join(',')}]` : null
  const semantic = vector ? Prisma.sql`coalesce(best.score,0)` : Prisma.sql`0::double precision`
  const bestChunk = vector ? Prisma.sql`LEFT JOIN LATERAL (
    SELECT c.content, 1 - (c.embedding <=> ${vector}::vector) AS score
    FROM email_message_chunks c WHERE c.message_id = m.id AND c.version = m.processing_version
      AND c.source_hash = p.source_hash AND c.embedding_model = ${input.embeddingModel ?? null}
    ORDER BY c.embedding <=> ${vector}::vector LIMIT 1
  ) best ON true` : Prisma.empty
  const document = Prisma.sql`to_tsvector('simple', concat_ws(' ',m.subject,coalesce(p.extracted_text,m.text_body)))`
  const snippet = vector ? Prisma.sql`left(coalesce(best.content,p.extracted_text,m.text_body),240)`
    : Prisma.sql`ts_headline('simple',coalesce(p.extracted_text,m.text_body),websearch_to_tsquery('simple',${query}),
      'StartSel=, StopSel=, MaxWords=35, MinWords=10')`
  const rows = await prisma.$queryRaw<{
    messageId: string; conversationId: string; subject: string; snippet: string; occurredAt: Date; score: number;
    textBody: string; processingVersion: number
  }[]>(Prisma.sql`
    SELECT m.id AS "messageId", m.conversation_id AS "conversationId", m.subject,
      m.text_body AS "textBody", m.processing_version AS "processingVersion",
      ${snippet} AS snippet, m.occurred_at AS "occurredAt",
      greatest(${semantic},ts_rank_cd(${document},websearch_to_tsquery('simple',${query}))) AS score
    FROM email_messages m LEFT JOIN email_message_processing p ON p.message_id = m.id ${bestChunk}
    WHERE m.mailbox_id = ${input.mailboxId}::uuid AND m.deleted_at IS NULL AND m.folder IN ('inbox', 'sent')
      AND (${document} @@ websearch_to_tsquery('simple',${query}) OR ${semantic} >= 0.65)
    ORDER BY score DESC,m.occurred_at DESC,m.id LIMIT ${Math.min(Math.max(input.limit ?? 30, 1), 50)}
  `)
  if (!await authorize()) return []
  return rows.map(({ textBody, processingVersion, ...row }) => ({ ...row,
    sourceHash: agentMailSourceHash(row.subject, textBody), sourceVersion: String(processingVersion),
    occurredAt: row.occurredAt.toISOString() }))
}
