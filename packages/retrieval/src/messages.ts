import {
  agentNoticePreservesContent,
  buildEntityPath,
  EMBEDDING_DIMENSIONS,
  readAgentMessageNoticeForMessage,
  type SearchPassage,
} from '@nessie/schemas'

import type { EntitySearchGenerator, GeneratorQuery, SearchHit, SearchViewer } from './entity-search-types.js'
import { fuseHybridCandidates } from './fusion.js'
import { lexicalCoverageTerms, searchTerms } from './lexical-query.js'
import { toVectorLiteral } from './query.js'

/**
 * Messages in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * One generator for people and for runs. What differs between them is which
 * threads they may read, which the caller resolves with the message thread
 * rule (`resolveMessageThreadAdmission`, `@nessie/team-admin`) over its own
 * reach and hands in: the rooms, and in them the room's own threads, the
 * agents' conversations and the mail conversations the reader may read.
 * Everything else is one SQL fragment, repeated in the exact-id query, the
 * words arm, the meaning arm and the card read, before any ordering or limit:
 * the organisation, the selected team, those threads, a live room, a live
 * non-system message, and the message's disclosure basis
 * (docs/standards/disclosure-boundaries.md). A search has nowhere to draw a
 * withheld placeholder, so a message whose basis the reader does not satisfy
 * is left out, never shown as a snippet: a person hands in the scopes they
 * hold and the messages a live grant lifts for them, the decision a thread
 * read makes (`personMessageBasisAdmission`, `api/src/services`); a run hands
 * in none and finds only messages with no basis at all. A hidden message
 * therefore never takes a place in either arm's window.
 *
 * Words use the `simple` configuration over `messages_content_simple_fts_idx`:
 * no language is assumed, so Czech, German and English are matched by their
 * own words.
 */

/** What the generator reads through: a `pg` pool or client, or `sqlReaderOf(prisma)`. */
export type SqlReader = {
  query: (text: string, values: unknown[]) => Promise<{ rows: unknown[] }>
}

/** A Prisma client as a `SqlReader`, for callers that hold no `pg` pool. */
export const sqlReaderOf = (prisma: {
  $queryRawUnsafe: <T = unknown>(query: string, ...values: unknown[]) => PromiseLike<T>
}): SqlReader => ({
  query: async (text, values) => ({ rows: await prisma.$queryRawUnsafe<unknown[]>(text, ...values) }),
})

/** Live display names of people, from the identity authority; never a stored copy. */
export type MessageAuthorNames = (userIds: readonly string[]) => Promise<ReadonlyMap<string, string | null>>

/**
 * The threads one reader may read, as the message thread rule resolved them
 * (`resolveMessageThreadAdmission`, `@nessie/team-admin`). The rule decides;
 * the generator only applies these sets, in the same `WHERE` as the rest of
 * the admission.
 */
export type MessageThreadAdmission = {
  /** The rooms whose threads may be read. Empty means nothing is read. */
  channelIds: readonly string[]
  /** Whether a room's own threads (no agent) are read. */
  roomThreads: boolean
  /** The agents whose conversations are read. */
  agentIds: readonly string[]
  /** The mailboxes whose mail conversations are read; any other mail conversation is not. */
  mailboxIds: readonly string[]
}

/**
 * Which messages that carry a disclosure basis this reader may find. The
 * caller decides with the read predicate; the generator applies the answer.
 */
export type MessageBasisAdmission =
  /** Only a message with no basis at all: a run, whose answer can travel where its sources may not. */
  | { kind: 'unrestricted' }
  /**
   * A person: a message whose every basis scope is one they hold, or one a
   * live disclosure grant lifts for them. The same decision as a thread read.
   */
  | {
    kind: 'viewer'
    heldScopes: readonly { scopeType: string; scopeId: string }[]
    liftedMessageIds: readonly string[]
  }

export const UNRESTRICTED_MESSAGES: MessageBasisAdmission = Object.freeze({ kind: 'unrestricted' })

export type MessageSearchScope = {
  /** The threads this viewer may search, inside the caller's own reach. */
  threads: MessageThreadAdmission
  /** The basis-carrying messages this viewer may find. */
  basis: MessageBasisAdmission
  /** Narrowing: messages a person wrote themselves. */
  authorUserId?: string
  /** Narrowing: messages a person or an agent sent. */
  senderId?: string
  createdBefore?: Date
  createdAfter?: Date
  /** Names the authors in a card's context; without it a person author is left unnamed. */
  authorNames?: MessageAuthorNames
}

/**
 * What a run-facing reader stamps for one returned message: the room it was
 * read from, and the private-conversation lineage of the message itself
 * (`recordMessageChannelRead`, `recordPrivateConversationMessageRead`).
 */
export type MessageHitBasis = {
  channelId: string
  threadId: string
  channelVisibility: string
  lineage: {
    agentId: string | null
    metadata: unknown
    onBehalfOfUserId: string | null
    role: string
    userId: string | null
    disclosureSources: readonly { sourceAuthorUserId: string | null; sourceChannelId: string }[]
  }
  /** The agent whose conversation the message is in; a private one's stamps `agent:<id>`. */
  threadAgent: { id: string; visibility: string } | null
}

const ARM_LIMIT_MAX = 400
const SEMANTIC_FLOOR = 0.3
const PASSAGE_LENGTH = 180
const TITLE_MAX = 300
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WORD = /[\p{L}\p{M}\p{N}]+/gu

type ArmRow = { id: string; created_at: Date | string; rank: number }
export type MessageCardRow = {
  id: string
  thread_id: string
  root_message_id: string | null
  content: string
  role: string
  metadata: unknown
  agent_id: string | null
  agent_name: string | null
  user_id: string | null
  on_behalf_of_user_id: string | null
  created_at: Date | string
  channel_id: string
  channel_label: string
  channel_visibility: string
  disclosure_sources: { sourceAuthorUserId: string | null; sourceChannelId: string }[] | null
  thread_agent_id: string | null
  thread_agent_visibility: string | null
}

/** Positional parameters for one statement. */
export class Params {
  readonly values: unknown[] = []

  add(value: unknown): string {
    this.values.push(value)
    return `$${this.values.length}`
  }
}

/**
 * Admission for one message row `m`, its thread `t` and room `c`, before any
 * ranking or limit. Every statement below carries it.
 */
export const admitted = (params: Params, viewer: SearchViewer, scope: MessageSearchScope): string => {
  const team = params.add(viewer.teamId)
  const clauses = [
    `c.organization_id = ${params.add(viewer.organizationId)}::uuid`,
    'c.deleted_at IS NULL',
    `EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = c.project_id
        AND (p.team_id = ${team}::uuid OR (p.team_id IS NULL AND EXISTS (
          SELECT 1 FROM teams tm WHERE tm.project_id = p.id AND tm.id = ${team}::uuid
        )))
    )`,
    ...threadAdmitted(params, scope.threads),
    'm.deleted_at IS NULL',
    `m.role <> 'system'`,
    basisAdmitted(params, scope.basis),
  ]
  if (scope.authorUserId) clauses.push(`m.user_id = ${params.add(scope.authorUserId)}::uuid`)
  if (scope.senderId) {
    const sender = params.add(scope.senderId)
    clauses.push(`(m.user_id = ${sender}::uuid OR m.agent_id = ${sender}::uuid)`)
  }
  if (scope.createdBefore) clauses.push(`m.created_at < ${params.add(scope.createdBefore)}`)
  if (scope.createdAfter) clauses.push(`m.created_at > ${params.add(scope.createdAfter)}`)
  return clauses.join('\n      AND ')
}

/**
 * The thread rule's sets for thread `t`: its room, then the room's own thread
 * or a readable agent's conversation, then no mail conversation outside the
 * readable mailboxes.
 */
const threadAdmitted = (params: Params, threads: MessageThreadAdmission): string[] => [
  `t.channel_id = ANY(${params.add([...threads.channelIds])}::uuid[])`,
  `((t.agent_id IS NULL AND ${params.add(threads.roomThreads)}::boolean)
        OR t.agent_id = ANY(${params.add([...threads.agentIds])}::uuid[]))`,
  `NOT EXISTS (SELECT 1 FROM email_conversations ec
        WHERE ec.thread_id = t.id AND ec.mailbox_id <> ALL(${params.add([...threads.mailboxIds])}::uuid[]))`,
]

/**
 * The message's basis: none at all, or (for a person) every scope on it one
 * the reader holds, or a message a live grant lifts for them.
 */
const basisAdmitted = (params: Params, basis: MessageBasisAdmission): string => {
  if (basis.kind === 'unrestricted') {
    return 'NOT EXISTS (SELECT 1 FROM message_basis_scopes mbs WHERE mbs.message_id = m.id)'
  }
  const types = params.add(basis.heldScopes.map((scope) => scope.scopeType))
  const ids = params.add(basis.heldScopes.map((scope) => scope.scopeId))
  return `(NOT EXISTS (SELECT 1 FROM message_basis_scopes mbs
          WHERE mbs.message_id = m.id AND NOT EXISTS (
            SELECT 1 FROM unnest(${types}::text[], ${ids}::text[]) AS held(scope_type, scope_id)
            WHERE held.scope_type = mbs.scope_type AND held.scope_id = mbs.scope_id::text))
        OR m.id = ANY(${params.add([...basis.liftedMessageIds])}::uuid[]))`
}

const FROM = `messages m
      JOIN threads t ON t.id = m.thread_id
      JOIN channels c ON c.id = t.channel_id`

/** The columns a message card is drawn from, and the joins that carry them. */
export const MESSAGE_CARD_SELECT = `m.id, m.thread_id, m.root_message_id, m.content, m.role::text AS role,
           m.metadata, m.agent_id, a.name AS agent_name, m.user_id, m.on_behalf_of_user_id, m.created_at,
           c.id AS channel_id, c.label AS channel_label, c.visibility::text AS channel_visibility,
           t.agent_id AS thread_agent_id, ta.visibility::text AS thread_agent_visibility,
           (SELECT json_agg(json_build_object(
              'sourceAuthorUserId', mds.source_author_user_id, 'sourceChannelId', mds.source_channel_id
            ) ORDER BY mds.source_channel_id, mds.source_author_user_id)
            FROM message_disclosure_sources mds WHERE mds.message_id = m.id) AS disclosure_sources`
export const MESSAGE_CARD_FROM = `${FROM}
    LEFT JOIN agents a ON a.id = m.agent_id
    LEFT JOIN agents ta ON ta.id = t.agent_id`

/** The words document; the expression is the one `messages_content_simple_fts_idx` indexes. */
const DOCUMENT = `to_tsvector('simple', m.content)`

const usableVector = (query: GeneratorQuery): string | null =>
  query.embedding
  && query.embeddingModel
  && query.embedding.length === EMBEDDING_DIMENSIONS
  && query.embedding.every(Number.isFinite)
    ? toVectorLiteral(query.embedding)
    : null

export const toDate = (value: Date | string): Date => value instanceof Date ? value : new Date(value)

const excerpt = (text: string, at: number): string => {
  if (text.length <= PASSAGE_LENGTH) return text
  const start = Math.max(0, at - Math.floor(PASSAGE_LENGTH / 3))
  const end = Math.min(text.length, start + PASSAGE_LENGTH)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

/** Where the query's words are in the message, or null for a match by meaning alone. */
const passageFor = (content: string, terms: readonly string[]): SearchPassage | null => {
  const text = content.normalize('NFC')
  const words = [...text.toLowerCase().matchAll(WORD)]
  for (const term of terms) {
    const at = words.find((word) => word[0].startsWith(term))?.index
    if (at !== undefined) return { text: excerpt(text, at), field: 'body', label: null }
  }
  return null
}

const titleOf = (content: string): string => {
  const line = content.normalize('NFC').replace(/\s+/g, ' ').trim()
  return line.length <= TITLE_MAX ? line : `${line.slice(0, TITLE_MAX - 1)}…`
}

export const cardFor = (
  row: MessageCardRow,
  exact: boolean,
  terms: readonly string[],
  authors: ReadonlyMap<string, string | null>,
): SearchHit<'message'> => {
  // A notice whose text is a server key, not words, is said by its key alone.
  const notice = readAgentMessageNoticeForMessage(row)
  const quotable = !notice || agentNoticePreservesContent(notice)
  const author = (row.user_id ? authors.get(row.user_id) : null) ?? row.agent_name ?? null
  const room = `#${row.channel_label}`
  return {
    card: {
      ref: { kind: 'message', id: row.id },
      title: quotable ? titleOf(row.content) : '',
      context: (author ? `${author} · ${room}` : room).slice(0, TITLE_MAX),
      state: notice ? notice.key : null,
      updatedAt: toDate(row.created_at).toISOString(),
      destination: buildEntityPath('message', {
        id: row.id, channelId: row.channel_id, threadId: row.thread_id, rootMessageId: row.root_message_id,
      }),
      visual: null,
    },
    passage: quotable ? passageFor(row.content, terms) : null,
    exact,
    basis: {
      channelId: row.channel_id,
      threadId: row.thread_id,
      channelVisibility: row.channel_visibility,
      lineage: {
        agentId: row.agent_id,
        metadata: row.metadata,
        onBehalfOfUserId: row.on_behalf_of_user_id,
        role: row.role,
        userId: row.user_id,
        disclosureSources: row.disclosure_sources ?? [],
      },
      threadAgent: row.thread_agent_id && row.thread_agent_visibility
        ? { id: row.thread_agent_id, visibility: row.thread_agent_visibility }
        : null,
    },
  }
}

/** The message generator over one reach. A run and a person differ only in the scope they hand in. */
export const createMessageSearchGenerator = (
  db: SqlReader,
  scope: MessageSearchScope,
): EntitySearchGenerator<'message'> => ({
  kind: 'message',
  authority: 'local',
  usesQueryVector: true,
  search: async ({ viewer, query, take }) => ({
    state: 'searched',
    hits: await searchMessagesForViewer(db, viewer, scope, query, take),
  }),
})

const searchMessagesForViewer = async (
  db: SqlReader,
  viewer: SearchViewer,
  scope: MessageSearchScope,
  query: GeneratorQuery,
  take: number,
): Promise<SearchHit<'message'>[]> => {
  const vector = query.mode === 'hybrid' ? usableVector(query) : null
  const exactIds = query.exactIds.filter((id) => UUID.test(id))
  if (scope.threads.channelIds.length === 0 || (!query.lexical && !vector && exactIds.length === 0)) return []
  const armLimit = Math.min(Math.max(take * 2, 40), ARM_LIMIT_MAX)

  const [exactRows, lexicalRows, semanticRows] = await Promise.all([
    exactIds.length > 0 ? (async () => {
      const params = new Params()
      const where = admitted(params, viewer, scope)
      const { rows } = await db.query(`SELECT m.id FROM ${FROM}
        WHERE ${where} AND m.id = ANY(${params.add(exactIds)}::uuid[])
        ORDER BY m.id
        LIMIT ${params.add(take)}`, params.values)
      return rows as { id: string }[]
    })() : Promise.resolve<{ id: string }[]>([]),
    query.lexical ? (async () => {
      const params = new Params()
      const where = admitted(params, viewer, scope)
      const lexical = params.add(query.lexical)
      const terms = params.add(lexicalCoverageTerms(query.lexical))
      // Words matched lead, so a message with every word beats one with some.
      const covered = `(SELECT count(*) FROM unnest(${terms}::text[]) AS w(term)
          WHERE ${DOCUMENT} @@ to_tsquery('simple', w.term))`
      const { rows } = await db.query(`SELECT m.id, m.created_at,
               row_number() OVER (ORDER BY ${covered} DESC, ts_rank_cd(${DOCUMENT}, q) DESC, m.created_at DESC, m.id)::int AS rank
        FROM ${FROM}, to_tsquery('simple', ${lexical}) q
        WHERE ${where} AND ${DOCUMENT} @@ q
        ORDER BY ${covered} DESC, ts_rank_cd(${DOCUMENT}, q) DESC, m.created_at DESC, m.id
        LIMIT ${params.add(armLimit)}`, params.values)
      return rows as ArmRow[]
    })() : Promise.resolve<ArmRow[]>([]),
    vector ? (async () => {
      const params = new Params()
      const where = admitted(params, viewer, scope)
      const literal = params.add(vector)
      // Materialise the admitted rows and their distances before ORDER BY/LIMIT:
      // an HNSW index scan on the base table can otherwise return nearest rows
      // first and filter afterwards, letting hidden rows consume the arm limit.
      const { rows } = await db.query(`WITH admitted AS MATERIALIZED (
          SELECT m.id, m.created_at, me.embedding <=> ${literal}::vector AS distance
          FROM ${FROM}
          JOIN message_embeddings me ON me.message_id = m.id
          WHERE ${where}
            AND me.status = 'indexed' AND me.embedding IS NOT NULL
            AND me.embedding_model = ${params.add(query.embeddingModel)} AND me.dims = ${params.add(EMBEDDING_DIMENSIONS)}
        )
        SELECT id, created_at,
               row_number() OVER (ORDER BY distance, created_at DESC, id)::int AS rank
        FROM admitted
        WHERE 1 - distance >= ${params.add(SEMANTIC_FLOOR)}
        ORDER BY distance, created_at DESC, id
        LIMIT ${params.add(armLimit)}`, params.values)
      return rows as ArmRow[]
    })() : Promise.resolve<ArmRow[]>([]),
  ])

  const exactIdSet = new Set(exactRows.map((row) => row.id))
  const candidate = (row: ArmRow) => ({ id: row.id, createdAt: toDate(row.created_at) })
  const fused = fuseHybridCandidates({
    lexicalCandidates: lexicalRows.map((row) => ({ candidate: candidate(row), rank: row.rank })),
    semanticCandidates: semanticRows.map((row) => ({ candidate: candidate(row), rank: row.rank })),
  })
  const order = [
    ...exactRows.map((row) => row.id),
    ...fused.map((entry) => entry.candidate.id).filter((id) => !exactIdSet.has(id)),
  ].slice(0, take)
  if (order.length === 0) return []

  // Authorise again at materialisation: a message that left the viewer's reach
  // since the candidate read is simply absent.
  const params = new Params()
  const where = admitted(params, viewer, scope)
  const { rows } = await db.query(`SELECT ${MESSAGE_CARD_SELECT}
    FROM ${MESSAGE_CARD_FROM}
    WHERE m.id = ANY(${params.add(order)}::uuid[]) AND ${where}`, params.values)
  const byId = new Map((rows as MessageCardRow[]).map((row) => [row.id, row]))
  const authorIds = [...new Set([...byId.values()].flatMap((row) => row.user_id ? [row.user_id] : []))]
  const authors = authorIds.length > 0 && scope.authorNames ? await scope.authorNames(authorIds) : new Map()
  const terms = searchTerms(query.text)
  return order.flatMap((id) => {
    const row = byId.get(id)
    return row ? [cardFor(row, exactIdSet.has(id), terms, authors)] : []
  })
}
