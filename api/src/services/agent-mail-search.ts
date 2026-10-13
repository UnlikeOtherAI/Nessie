import { Prisma, type PrismaClient } from '@prisma/client'
import type { ModelClient } from '@nessie/runtime'
import { attributionFromActorContext } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, redactDetectedSecrets, type AuthorizedActionContext } from '@nessie/schemas'
import { getQueryEmbedding } from './search-query-embedding.js'

export const searchMailboxMessages = async (
  prisma: PrismaClient, model: ModelClient | null,
  input: { mailboxId: string; query: string; actor: AuthorizedActionContext },
) => {
  const query = input.query.trim().slice(0, 500)
  if (!query) return []
  let embedding = await getQueryEmbedding(model, redactDetectedSecrets(query),
    attributionFromActorContext(input.actor, { systemComponent: 'agent-email.search' }))
  if (embedding && (embedding.length !== EMBEDDING_DIMENSIONS || !embedding.every(Number.isFinite))) embedding = null
  const vector = embedding ? `[${embedding.join(',')}]` : null
  const semantic = vector ? Prisma.sql`CASE WHEN p.embedding_model = ${model?.embeddingModel ?? null}
    AND p.index_state = 'indexed' AND p.version = m.processing_version
    THEN 1 - (p.embedding <=> ${vector}::vector) ELSE 0 END` : Prisma.sql`0::double precision`
  const document = Prisma.sql`to_tsvector('simple', concat_ws(' ',m.subject,coalesce(p.extracted_text,m.text_body)))`
  const rows = await prisma.$queryRaw<{
    messageId: string; conversationId: string; subject: string; snippet: string; occurredAt: Date; score: number
  }[]>(Prisma.sql`
    SELECT m.id AS "messageId", m.conversation_id AS "conversationId", m.subject,
      left(coalesce(p.extracted_text,m.text_body),240) AS snippet, m.occurred_at AS "occurredAt",
      greatest(${semantic},ts_rank_cd(${document},websearch_to_tsquery('simple',${query}))) AS score
    FROM email_messages m LEFT JOIN email_message_processing p ON p.message_id = m.id
    WHERE m.mailbox_id = ${input.mailboxId}::uuid AND m.deleted_at IS NULL AND m.folder <> 'spam'
      AND (${document} @@ websearch_to_tsquery('simple',${query}) OR ${semantic} >= 0.65)
    ORDER BY score DESC,m.occurred_at DESC,m.id LIMIT 30
  `)
  return rows.map((row) => ({ ...row, occurredAt: row.occurredAt.toISOString() }))
}
