import { Prisma, type PrismaClient } from '@prisma/client'
import {
  fuseHybridCandidates,
  generatorSetOf,
  lexicalCoverageTerms,
  searchEntities,
  toVectorLiteral,
  type EntitySearchGenerator,
  type GeneratorQuery,
  type SearchContinuationCodec,
  type SearchHit,
  type SearchViewer,
} from '@nessie/retrieval'
import { buildEntityPath, EMBEDDING_DIMENSIONS, type SearchPassage } from '@nessie/schemas'
import { agentMailSourceHash } from './agent-mail-source.js'

/**
 * Agent mail in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * The reach is the list of agent mailboxes the viewer may read, resolved by
 * the mailbox gate before the query (`listReadableAgentMailboxIds`, or one
 * mailbox a page or a tool already admitted). Admission is one SQL fragment
 * inside every candidate query and the card read: that reach, in the selected
 * team, live mailboxes only, and only Inbox and Sent mail, so Screening, Spam
 * and Quarantine are never a candidate, a passage or a card. Words and meaning
 * fuse through the shared rank (`fuseHybridCandidates`).
 */

const ARM_LIMIT_MAX = 400
/** Cosine similarity a message's nearest chunk needs before meaning alone finds it. */
const SEMANTIC_FLOOR = 0.65
const TITLE_MAX = 300
const PASSAGE_MAX = 400
const CONTEXT_MAX = 300
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Which agent mailboxes a search may read: decided by the mailbox gate, asked again when the cards are read. */
export type AgentMailReach = {
  readableMailboxIds: () => Promise<readonly string[]>
}

type ArmRow = { id: string; occurred_at: Date; rank: number }
type CardRow = {
  id: string
  mailbox_id: string
  conversation_id: string
  subject: string
  text_body: string
  processing_version: number
  from_address: string
  from_name: string | null
  folder: string
  occurred_at: Date
  agent_id: string
  agent_name: string
  subject_match: boolean
  body_passage: string | null
}

const uuidList = (ids: readonly string[]): Prisma.Sql => Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))

/** Admission for one message row `m`, before any ranking or limit. */
const admitted = (viewer: SearchViewer, mailboxIds: readonly string[]): Prisma.Sql => Prisma.sql`
  m.organization_id = ${viewer.organizationId}::uuid
  AND m.mailbox_id IN (${uuidList(mailboxIds)})
  AND m.deleted_at IS NULL
  AND m.folder IN ('inbox', 'sent')
  AND EXISTS (
    SELECT 1 FROM agent_mailboxes am
    WHERE am.id = m.mailbox_id AND am.organization_id = m.organization_id
      AND am.team_id = ${viewer.teamId}::uuid AND am.retired_at IS NULL AND am.deleted_at IS NULL
  )`

/** The message text the words arm reads, in the `simple` configuration: no language is assumed. */
const mailDocument = Prisma.sql`to_tsvector('simple', concat_ws(' ', m.subject, coalesce(p.extracted_text, m.text_body)))`

const usableVector = (query: GeneratorQuery): string | null =>
  query.mode === 'hybrid'
  && query.embedding
  && query.embeddingModel
  && query.embedding.length === EMBEDDING_DIMENSIONS
  && query.embedding.every(Number.isFinite)
    ? toVectorLiteral(query.embedding)
    : null

const passageFor = (row: CardRow): SearchPassage | null => {
  if (row.subject_match && row.subject) return { text: row.subject.slice(0, PASSAGE_MAX), field: 'subject', label: null }
  const body = row.body_passage?.replace(/\s+/g, ' ').trim()
  return body ? { text: body.slice(0, PASSAGE_MAX), field: 'body', label: null } : null
}

const hitFor = (row: CardRow, exact: boolean): SearchHit<'mail_message'> => ({
  card: {
    ref: { kind: 'mail_message', id: row.id },
    title: row.subject.slice(0, TITLE_MAX),
    context: `${row.from_name?.trim() || row.from_address} · ${row.agent_name}`.slice(0, CONTEXT_MAX),
    state: row.folder,
    updatedAt: row.occurred_at.toISOString(),
    destination: buildEntityPath('mail_message', {
      id: row.id, agentId: row.agent_id, conversationId: row.conversation_id,
    }),
    visual: null,
  },
  passage: passageFor(row),
  exact,
  basis: {
    mailboxId: row.mailbox_id,
    conversationId: row.conversation_id,
    sourceVersion: String(row.processing_version),
    sourceHash: agentMailSourceHash(row.subject, row.text_body),
  },
})

const searchAgentMailForViewer = async (
  prisma: PrismaClient,
  reach: AgentMailReach,
  viewer: SearchViewer,
  query: GeneratorQuery,
  take: number,
): Promise<{ state: 'searched'; hits: SearchHit<'mail_message'>[] }> => {
  const mailboxIds = await reach.readableMailboxIds()
  const vector = usableVector(query)
  const exactIds = query.exactIds.filter((id) => UUID.test(id))
  if (mailboxIds.length === 0 || (!query.lexical && !vector && exactIds.length === 0)) {
    return { state: 'searched', hits: [] }
  }
  const where = admitted(viewer, mailboxIds)
  const armLimit = Math.min(Math.max(take * 2, 40), ARM_LIMIT_MAX)

  const exactRows = exactIds.length > 0 ? await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT m.id FROM email_messages m
    WHERE ${where} AND m.id IN (${uuidList(exactIds)})
    ORDER BY m.id
    LIMIT ${take}`) : []
  // Words matched lead, so a message with every word beats one with some.
  const covered = Prisma.sql`(SELECT count(*) FROM unnest(${lexicalCoverageTerms(query.lexical)}::text[]) AS w(term)
    WHERE ${mailDocument} @@ to_tsquery('simple', w.term))`
  const lexicalRows = query.lexical ? await prisma.$queryRaw<ArmRow[]>(Prisma.sql`
    SELECT m.id, m.occurred_at,
           row_number() OVER (ORDER BY ${covered} DESC, ts_rank_cd(${mailDocument}, q) DESC,
                              m.occurred_at DESC, m.id)::int AS rank
    FROM email_messages m
    LEFT JOIN email_message_processing p ON p.message_id = m.id
    CROSS JOIN to_tsquery('simple', ${query.lexical}) q
    WHERE ${where} AND ${mailDocument} @@ q
    ORDER BY ${covered} DESC, ts_rank_cd(${mailDocument}, q) DESC, m.occurred_at DESC, m.id
    LIMIT ${armLimit}`) : []
  // A message is as near as its nearest chunk of the current extraction, over
  // the admitted set materialised before the distance order and limit.
  const semanticRows = vector ? await prisma.$queryRaw<ArmRow[]>(Prisma.sql`
    WITH admitted AS MATERIALIZED (
      SELECT m.id, m.occurred_at, m.processing_version
      FROM email_messages m
      WHERE ${where}
    )
    SELECT a.id, a.occurred_at,
           row_number() OVER (ORDER BY best.distance, a.occurred_at DESC, a.id)::int AS rank
    FROM admitted a
    JOIN email_message_processing p ON p.message_id = a.id
    JOIN LATERAL (
      SELECT min(c.embedding <=> ${vector}::vector) AS distance
      FROM email_message_chunks c
      WHERE c.message_id = a.id AND c.version = a.processing_version AND c.source_hash = p.source_hash
        AND c.embedding_model = ${query.embeddingModel}
    ) best ON best.distance IS NOT NULL
    WHERE 1 - best.distance >= ${SEMANTIC_FLOOR}
    ORDER BY best.distance, a.occurred_at DESC, a.id
    LIMIT ${armLimit}`) : []

  const exactSet = new Set(exactRows.map((row) => row.id))
  const candidate = (row: ArmRow) => ({ id: row.id, createdAt: row.occurred_at })
  const fused = fuseHybridCandidates({
    lexicalCandidates: lexicalRows.map((row) => ({ candidate: candidate(row), rank: row.rank })),
    semanticCandidates: semanticRows.map((row) => ({ candidate: candidate(row), rank: row.rank })),
  })
  const order = [
    ...exactRows.map((row) => row.id),
    ...fused.map((entry) => entry.candidate.id).filter((id) => !exactSet.has(id)),
  ].slice(0, take)
  if (order.length === 0) return { state: 'searched', hits: [] }

  // Authorise again at materialisation: a mailbox whose grant was revoked
  // while the candidates were read is simply absent.
  const current = await reach.readableMailboxIds()
  if (current.length === 0) return { state: 'searched', hits: [] }
  const lexical = query.lexical
  const rows = await prisma.$queryRaw<CardRow[]>(Prisma.sql`
    SELECT m.id, m.mailbox_id, m.conversation_id, m.subject, m.text_body, m.processing_version,
           m.from_address, m.from_name, m.folder, m.occurred_at, am.agent_id, a.name AS agent_name,
           ${lexical
             ? Prisma.sql`to_tsvector('simple', m.subject) @@ to_tsquery('simple', ${lexical})`
             : Prisma.sql`false`} AS subject_match,
           ${lexical
             ? Prisma.sql`CASE WHEN ${mailDocument} @@ to_tsquery('simple', ${lexical})
                 THEN ts_headline('simple', coalesce(p.extracted_text, m.text_body), to_tsquery('simple', ${lexical}),
                   'StartSel=, StopSel=, MaxWords=35, MinWords=10') END`
             : Prisma.sql`NULL::text`} AS body_passage
    FROM email_messages m
    JOIN agent_mailboxes am ON am.id = m.mailbox_id
    JOIN agents a ON a.id = am.agent_id
    LEFT JOIN email_message_processing p ON p.message_id = m.id
    WHERE m.id IN (${uuidList(order)}) AND ${admitted(viewer, current)}`)
  const byId = new Map(rows.map((row) => [row.id, row]))
  return {
    state: 'searched',
    hits: order.flatMap((id) => {
      const row = byId.get(id)
      return row ? [hitFor(row, exactSet.has(id))] : []
    }),
  }
}

/** The agent-mail generator for one viewer and one reach. */
export const createAgentMailSearchGenerator = (
  prisma: PrismaClient,
  reach: AgentMailReach,
): EntitySearchGenerator<'mail_message'> => ({
  kind: 'mail_message',
  authority: 'local',
  usesQueryVector: true,
  search: async ({ viewer, query, take }) => searchAgentMailForViewer(prisma, reach, viewer, query, take),
})

/** One mailbox's page and its agent's tool show one page of results and never continue it. */
const UNPAGED: SearchContinuationCodec = {
  seal: () => '',
  open: () => {
    throw new Error('Agent mailbox search does not continue')
  },
}

/**
 * The shared search over agent mail alone, for a caller that already admitted
 * its mailboxes: the mailbox page and the agent's `email_search` tool.
 */
export const searchAgentMailboxes = async (
  prisma: PrismaClient,
  input: {
    viewer: SearchViewer
    reach: AgentMailReach
    query: string
    limit: number
    /** The coalescing query-vector cache; never throws, null on any failure. */
    embedQuery: (text: string) => Promise<number[] | null>
    embeddingModel: string | null
  },
): Promise<SearchHit<'mail_message'>[]> => {
  const query = input.query.trim().slice(0, 500)
  if (!query) return []
  const result = await searchEntities({
    viewer: input.viewer,
    request: { query, mode: 'hybrid', kinds: ['mail_message'], limit: input.limit },
    generators: generatorSetOf(createAgentMailSearchGenerator(prisma, input.reach)),
    embedQuery: input.embedQuery,
    embeddingModel: input.embeddingModel,
    continuation: UNPAGED,
  })
  return result.hits as SearchHit<'mail_message'>[]
}
