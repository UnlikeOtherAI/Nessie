import { Prisma, type PrismaClient } from '@prisma/client'
import { attributionFromActorContext, type ModelClient } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, SystemToolFeedbackReportSchema, redactDetectedSecrets,
  type AuthorizedActionContext, type SystemToolFeedbackQuery } from '@nessie/schemas'
import { getQueryEmbedding } from './search-query-embedding.js'

const reportColumns = Prisma.sql`f.id, f.organization_id AS "organizationId", f.team_id AS "teamId",
  f.agent_id AS "agentId", f.run_id AS "runId", f.user_id AS "userId", f.title, f.expected, f.discovered, f.effort,
  f.voice_session_id AS "voiceSessionId",
  f.tools, f.suggested_fix AS "suggestedFix", f.created_at AS "createdAt",
  f.embedding_status AS "embeddingStatus", f.embedding_model AS "embeddingModel"`

type RawReport = Record<string, unknown> & { createdAt: Date; suggestedFix: string | null }
const parseReport = (row: RawReport) => SystemToolFeedbackReportSchema.parse({ ...row,
  createdAt: row.createdAt.toISOString(), suggestedFix: row.suggestedFix ?? undefined })

/** Platform operational feedback; source conversations are deliberately never joined. */
export const listSystemToolFeedback = async (
  prisma: PrismaClient, modelClient: ModelClient | null, actor: AuthorizedActionContext,
  query: SystemToolFeedbackQuery,
) => {
  const model = modelClient?.embeddingModel ?? null
  let vector: number[] | null = null
  if (query.similarTo && model) {
    const anchors = await prisma.$queryRaw<{ embedding: string }[]>(Prisma.sql`
      SELECT embedding::text FROM system_tool_feedback WHERE id = ${query.similarTo}::uuid
        AND embedding_model = ${model} AND embedding_status = 'indexed'
        AND vector_dims(embedding) = ${EMBEDDING_DIMENSIONS}
    `)
    if (anchors[0]) vector = JSON.parse(anchors[0].embedding) as number[]
  } else if (query.query) {
    vector = await getQueryEmbedding(modelClient, redactDetectedSecrets(query.query),
      attributionFromActorContext(actor, { systemComponent: 'system-tool-feedback-search' }))
  }
  if (vector && (vector.length !== EMBEDDING_DIMENSIONS || !vector.every(Number.isFinite))) vector = null
  const serialized = vector ? `[${vector.join(',')}]` : null
  const eligible = Prisma.sql`f.embedding_model = ${model} AND f.embedding_status = 'indexed'
    AND vector_dims(f.embedding) = ${EMBEDDING_DIMENSIONS}`
  const similarity = serialized
    ? Prisma.sql`CASE WHEN ${eligible} THEN 1 - (f.embedding <=> ${serialized}::vector) END`
    : Prisma.sql`NULL::double precision`
  const queryMatch = query.similarTo ? Prisma.sql`FALSE` : Prisma.sql`${similarity} >= ${query.minimumSimilarity}`
  const filters = Prisma.sql`
    (${query.status} = 'all' OR f.embedding_status = ${query.status})
    AND (${query.tool} = '' OR ${query.tool} = ANY(f.tools))
    AND (${query.query} = '' OR ${queryMatch} OR
      concat_ws(' ', f.title, f.expected, f.discovered, f.effort, array_to_string(f.tools, ' '))
      ILIKE ${`%${query.query}%`})
    AND (${query.similarTo ?? null}::uuid IS NULL OR
      (f.id <> ${query.similarTo ?? null}::uuid AND ${similarity} >= ${query.minimumSimilarity}))
  `
  const order = query.sort === 'similarity' && serialized
    ? Prisma.sql`similarity DESC NULLS LAST, f.created_at DESC, f.id`
    : query.sort === 'oldest' ? Prisma.sql`f.created_at ASC, f.id` : Prisma.sql`f.created_at DESC, f.id`
  const rows = await prisma.$queryRaw<RawReport[]>(Prisma.sql`
    SELECT ${reportColumns}, ${similarity} AS similarity FROM system_tool_feedback f
    WHERE ${filters} ORDER BY ${order} LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
  `)
  const counts = await prisma.$queryRaw<{ total: bigint }[]>(Prisma.sql`
    SELECT count(*) AS total FROM system_tool_feedback f WHERE ${filters}
  `)
  return { reports: rows.map(parseReport), total: Number(counts[0]?.total ?? 0), semanticAvailable: Boolean(vector) }
}

export const readSystemToolFeedback = async (prisma: PrismaClient, id: string) => {
  const rows = await prisma.$queryRaw<RawReport[]>(Prisma.sql`
    SELECT ${reportColumns}, NULL::double precision AS similarity FROM system_tool_feedback f WHERE id = ${id}::uuid
  `)
  return rows[0] ? parseReport(rows[0]) : null
}
