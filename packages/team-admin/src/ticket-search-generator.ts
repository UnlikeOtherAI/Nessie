import { Prisma, type PrismaClient } from '@prisma/client'
import {
  fuseHybridCandidates,
  searchTerms,
  toVectorLiteral,
  type EntitySearchGenerator,
  type GeneratorQuery,
  type SearchHit,
  type SearchViewer,
} from '@nessie/retrieval'
import {
  buildEntityPath,
  EMBEDDING_DIMENSIONS,
  TaskTypeSummarySchema,
  type SearchPassage,
} from '@nessie/schemas'

import { providerName } from './board-source-assignee-writeback.js'
import { listAccessibleProjectIds } from './project-structure.js'
import {
  admittedTicket,
  ticketExactIds,
  ticketExactMatches,
  ticketWordMatches,
  uuidList,
  type TicketAdmission,
  type TicketMatchSource,
} from './ticket-search-match.js'

/**
 * Tickets in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * Admission is `admittedTicket`, repeated inside every candidate query and
 * again when the cards are read: the viewer's projects in the selected team
 * (`listAccessibleProjectIds`, the predicate behind every ticket read), a live
 * project with a board doorway, not archived, and the search-safe rule for a
 * ticket a run derived. Words are the ticket's own text, its comments, its
 * text and number field values and the labels of its chosen options
 * (`ticketWordMatches`); meaning is `task_embeddings`. A hidden ticket
 * therefore never occupies a place in either arm's window.
 */

const ARM_LIMIT_MAX = 400
const SEMANTIC_FLOOR = 0.3
const PASSAGE_LENGTH = 180
const TITLE_MAX = 300
const LABEL_MAX = 120
/** Field types whose stored value is what a person reads; choices are matched by their labels. */
const READABLE_FIELD_TYPES = new Set(['text', 'number', 'url', 'date'])

type ArmRow = { id: string; created_at: Date; updated_at: Date; rank: number }
type WordRow = ArmRow & { source: TicketMatchSource; source_id: string | null }
type CardRow = {
  id: string
  title: string | null
  purpose: string | null
  detail: string | null
  status: string
  updated_at: Date
  project_id: string
  project_name: string
  board_name: string | null
  board_is_default: boolean | null
  type_id: string | null
  type_name: string | null
  type_system_name_key: string | null
  type_role: string | null
  type_color: string | null
  type_icon: string | null
  external_key: string | null
  provider: string | null
  field_values: unknown
}
type FieldDefinitionRow = { id: string; project_id: string; name: string; type: string; options: unknown }
type CommentRow = { id: string; body: string }
/** Where the words matched, read back for the passage. */
type MatchedIn = { source: TicketMatchSource; sourceId: string | null }

const usableVector = (query: GeneratorQuery): string | null =>
  query.embedding
  && query.embeddingModel
  && query.embedding.length === EMBEDDING_DIMENSIONS
  && query.embedding.every(Number.isFinite)
    ? toVectorLiteral(query.embedding)
    : null

const excerpt = (text: string, at: number): string => {
  if (text.length <= PASSAGE_LENGTH) return text
  const start = Math.max(0, at - Math.floor(PASSAGE_LENGTH / 3))
  const end = Math.min(text.length, start + PASSAGE_LENGTH)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

/** Where in a text the first word starting with a query word is, or undefined. */
const matchAt = (value: string, terms: readonly string[]): number | undefined => {
  const words = [...value.toLowerCase().matchAll(/[\p{L}\p{M}\p{N}]+/gu)]
  for (const term of terms) {
    const at = words.find((word) => word[0].startsWith(term))?.index
    if (at !== undefined) return at
  }
  return undefined
}

const quoted = (value: string | null, terms: readonly string[]): { text: string; at: number } | null => {
  const text = value?.normalize('NFC')
  if (!text) return null
  const at = matchAt(text, terms)
  return at === undefined ? null : { text: excerpt(text, at), at }
}

/** The first of the ticket's own fields whose words start with a query word. */
const ticketPassage = (row: CardRow, terms: readonly string[]): SearchPassage | null => {
  const fields: [SearchPassage['field'], string | null][] = [
    ['title', row.title], ['body', row.purpose], ['body', row.detail], ['external_key', row.external_key],
  ]
  for (const [field, value] of fields) {
    const found = quoted(value, terms)
    if (found) return { text: found.text, field, label: null }
  }
  return null
}

const fieldValueText = (value: unknown): string | null =>
  typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : null

const optionLabels = (options: unknown, chosen: unknown): string[] => {
  const ids = new Set(Array.isArray(chosen) ? chosen : [chosen])
  return Array.isArray(options)
    ? options.flatMap((option: { id?: unknown; label?: unknown }) =>
        ids.has(option?.id) && typeof option.label === 'string' ? [option.label] : [])
    : []
}

/** The custom field whose value or chosen option the words matched in, named by the field. */
const fieldPassage = (
  row: CardRow,
  definitions: readonly FieldDefinitionRow[],
  terms: readonly string[],
): SearchPassage | null => {
  const values = row.field_values && typeof row.field_values === 'object'
    ? row.field_values as Record<string, unknown> : {}
  for (const definition of definitions) {
    const value = values[definition.id]
    if (value === undefined || value === null) continue
    const texts = READABLE_FIELD_TYPES.has(definition.type)
      ? [fieldValueText(value)]
      : definition.type === 'select' || definition.type === 'multi_select'
        ? optionLabels(definition.options, value) : []
    for (const text of texts) {
      const found = quoted(text, terms)
      if (found) return { text: found.text, field: 'custom_field', label: definition.name.slice(0, LABEL_MAX) }
    }
  }
  return null
}

/**
 * What the person sees the match in: the place the words arm matched, the
 * provider key they pasted, or — for a meaning-only hit — a field whose words
 * start with a query word, else nothing.
 */
const passageFor = (
  row: CardRow,
  matched: MatchedIn | undefined,
  context: { terms: readonly string[]; keyMatch: boolean; comments: Map<string, CommentRow>
    definitions: readonly FieldDefinitionRow[] },
): SearchPassage | null => {
  if (context.keyMatch && row.external_key) return { text: row.external_key, field: 'external_key', label: null }
  if (matched?.source === 'comment' && matched.sourceId) {
    const body = context.comments.get(matched.sourceId)?.body ?? null
    const found = quoted(body, context.terms)
    if (found) return { text: found.text, field: 'comment', label: null }
  }
  if (matched?.source === 'field' || matched?.source === 'option') {
    return fieldPassage(row, context.definitions, context.terms)
  }
  return ticketPassage(row, context.terms)
}

const cardFor = (row: CardRow, exact: boolean, passage: SearchPassage | null): SearchHit<'ticket'> => {
  const taskType = row.type_id ? TaskTypeSummarySchema.safeParse({
    id: row.type_id, name: row.type_name, systemNameKey: row.type_system_name_key, role: row.type_role,
    color: row.type_color, icon: row.type_icon,
  }) : null
  const board = row.board_name && row.board_is_default === false ? ` · ${row.board_name}` : ''
  // A mirrored ticket says where it comes from, as its card on the board does.
  const source = row.external_key && row.provider ? ` · ${providerName(row.provider)} ${row.external_key}` : ''
  return {
    card: {
      ref: { kind: 'ticket', id: row.id },
      title: (row.title ?? '').slice(0, TITLE_MAX),
      context: `${row.project_name}${board}${source}`.slice(0, TITLE_MAX),
      state: row.status,
      updatedAt: row.updated_at.toISOString(),
      destination: buildEntityPath('ticket', { id: row.id, projectId: row.project_id }),
      visual: taskType?.success ? { type: 'ticket_type', taskType: taskType.data } : null,
    },
    passage,
    exact,
    basis: { projectId: row.project_id },
  }
}

/**
 * The ticket generator for one viewer. `isOrganizationAdmin` is resolved by
 * the caller from the live membership, as every project read does.
 */
export const createTicketSearchGenerator = (
  prisma: PrismaClient,
  authority: { isOrganizationAdmin: boolean },
): EntitySearchGenerator<'ticket'> => ({
  kind: 'ticket',
  authority: 'local',
  usesQueryVector: true,
  search: async ({ viewer, query, take }) => searchTicketsForViewer(prisma, viewer, authority, query, take),
})

/** Read the cards, their matched comments and their projects' field definitions, all admitted again. */
const materialise = async (prisma: PrismaClient, admission: TicketAdmission, order: readonly string[],
  commentIds: readonly string[]) => {
  const where = admittedTicket(admission)
  const rows = await prisma.$queryRaw<CardRow[]>(Prisma.sql`
    SELECT t.id, t.title, t.purpose, t.detail, t.status::text AS status, t.updated_at, t.project_id,
           p.name AS project_name, b.name AS board_name, b.is_default AS board_is_default,
           tt.id AS type_id, tt.name AS type_name, tt.system_name_key::text AS type_system_name_key,
           tt.role::text AS type_role, tt.color AS type_color, tt.icon AS type_icon, tel.external_key,
           bs.provider::text AS provider, t.field_values
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    LEFT JOIN boards b ON b.id = t.board_id
    LEFT JOIN task_types tt ON tt.id = t.type_id
    LEFT JOIN task_external_links tel ON tel.task_id = t.id
    LEFT JOIN board_sources bs ON bs.id = tel.source_id
    WHERE t.id IN (${uuidList(order)}) AND ${where}`)
  const projectIds = [...new Set(rows.map((row) => row.project_id))]
  const [comments, definitions] = await Promise.all([
    commentIds.length > 0 && rows.length > 0 ? prisma.$queryRaw<CommentRow[]>(Prisma.sql`
      SELECT c.id, c.body FROM task_comments c
      WHERE c.id IN (${uuidList(commentIds)}) AND c.deleted_at IS NULL
        AND c.task_id IN (${uuidList(rows.map((row) => row.id))})`) : [],
    projectIds.length > 0 ? prisma.$queryRaw<FieldDefinitionRow[]>(Prisma.sql`
      SELECT d.id, d.project_id, d.name, d.type::text AS type, d.options
      FROM task_field_definitions d
      WHERE d.project_id IN (${uuidList(projectIds)}) AND d.type <> 'user'
      ORDER BY d.project_id, d.position, d.id`) : [],
  ])
  return { rows, comments: new Map(comments.map((comment) => [comment.id, comment])), definitions }
}

const searchTicketsForViewer = async (
  prisma: PrismaClient,
  viewer: SearchViewer,
  authority: { isOrganizationAdmin: boolean },
  query: GeneratorQuery,
  take: number,
): Promise<{ state: 'searched'; hits: SearchHit<'ticket'>[] }> => {
  const projectIds = await listAccessibleProjectIds(prisma, { ...viewer, ...authority })
  const vector = usableVector(query)
  const exactIds = ticketExactIds(query.exactIds)
  if (projectIds.length === 0 || (!query.lexical && !vector && exactIds.length === 0)) {
    return { state: 'searched', hits: [] }
  }
  const admission: TicketAdmission = {
    organizationId: viewer.organizationId,
    teamId: viewer.teamId,
    projectIds,
    includeArchived: false,
  }
  const where = admittedTicket(admission)
  const armLimit = Math.min(Math.max(take * 2, 40), ARM_LIMIT_MAX)

  const exactRows = await prisma.$queryRaw<{ id: string; key_match: boolean }[]>(Prisma.sql`
    SELECT e.id, e.key_match FROM (${ticketExactMatches(admission, exactIds, query.text)}) e
    ORDER BY e.id
    LIMIT ${take}`)
  // One row per ticket: its best score, and the place its words are best explained by.
  const lexicalRows = query.lexical ? await prisma.$queryRaw<WordRow[]>(Prisma.sql`
    SELECT w.id, w.created_at, w.updated_at, w.source, w.source_id,
           row_number() OVER (ORDER BY w.cover DESC, w.best DESC, w.updated_at DESC, w.id)::int AS rank
    FROM (
      SELECT DISTINCT ON (m.id) m.id, m.created_at, m.updated_at, m.source, m.source_id,
             max(m.score) OVER (PARTITION BY m.id) AS best,
             max(m.coverage) OVER (PARTITION BY m.id) AS cover
      FROM (${ticketWordMatches(admission, query.lexical)}) m
      ORDER BY m.id, m.coverage DESC, m.priority, m.score DESC, m.source_id
    ) w
    ORDER BY w.cover DESC, w.best DESC, w.updated_at DESC, w.id
    LIMIT ${armLimit}`) : []
  const semanticRows = vector && query.mode === 'hybrid' ? await prisma.$queryRaw<ArmRow[]>(Prisma.sql`
    WITH admitted AS MATERIALIZED (
      SELECT t.id, t.created_at, t.updated_at, te.embedding <=> ${vector}::vector AS distance
      FROM tasks t
      JOIN task_embeddings te ON te.task_id = t.id
      WHERE ${where}
        AND te.status = 'indexed' AND te.embedding IS NOT NULL
        AND te.embedding_model = ${query.embeddingModel} AND te.dims = ${EMBEDDING_DIMENSIONS}
    )
    SELECT id, created_at, updated_at,
           row_number() OVER (ORDER BY distance, updated_at DESC, id)::int AS rank
    FROM admitted
    WHERE 1 - distance >= ${SEMANTIC_FLOOR}
    ORDER BY distance, updated_at DESC, id
    LIMIT ${armLimit}`) : []

  const exactIdSet = new Set(exactRows.map((row) => row.id))
  const keyMatches = new Set(exactRows.filter((row) => row.key_match).map((row) => row.id))
  const candidate = (row: ArmRow) => ({ id: row.id, createdAt: row.created_at, lastAccessedAt: row.updated_at })
  const fused = fuseHybridCandidates({
    lexicalCandidates: lexicalRows.map((row) => ({ candidate: candidate(row), rank: row.rank })),
    semanticCandidates: semanticRows.map((row) => ({ candidate: candidate(row), rank: row.rank })),
  })
  const order = [
    ...exactRows.map((row) => row.id),
    ...fused.map((entry) => entry.candidate.id).filter((id) => !exactIdSet.has(id)),
  ].slice(0, take)
  if (order.length === 0) return { state: 'searched', hits: [] }

  const matched = new Map(lexicalRows.map((row): [string, MatchedIn] =>
    [row.id, { source: row.source, sourceId: row.source_id }]))
  const commentIds = lexicalRows.flatMap((row) =>
    row.source === 'comment' && row.source_id && order.includes(row.id) ? [row.source_id] : [])
  // Authorise again at materialisation: a ticket that left the viewer's reach
  // since the candidate read is simply absent.
  const { rows, comments, definitions } = await materialise(prisma, admission, order, commentIds)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const terms = searchTerms(query.text)
  return {
    state: 'searched',
    hits: order.flatMap((id) => {
      const row = byId.get(id)
      if (!row) return []
      const passage = passageFor(row, matched.get(id), {
        terms, keyMatch: keyMatches.has(id), comments,
        definitions: definitions.filter((definition) => definition.project_id === row.project_id),
      })
      return [cardFor(row, exactIdSet.has(id), passage)]
    }),
  }
}
