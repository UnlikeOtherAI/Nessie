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

import { listAccessibleProjectIds } from './project-structure.js'

/**
 * Tickets in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * Admission is one SQL fragment, repeated inside every candidate query and
 * again when the cards are read: the viewer's projects in the selected team
 * (`listAccessibleProjectIds`, the predicate behind every ticket read), a live
 * project with a board doorway, not archived, and — for a ticket a run derived
 * — the search-safe rule of `runIsSearchSafe` and `canUserReadRunDerivedRecord`
 * written as SQL: a public room, no basis on the run or its trigger, and no
 * agent mailbox behind it. A hidden ticket therefore never occupies a place in
 * either arm's window.
 */

const ARM_LIMIT_MAX = 400
const SEMANTIC_FLOOR = 0.3
const PASSAGE_LENGTH = 180
const TITLE_MAX = 300

type ArmRow = { id: string; created_at: Date; updated_at: Date; rank: number }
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
}

const uuidList = (ids: readonly string[]): Prisma.Sql =>
  Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))

/** Admission for one ticket row `t`, before any ranking or limit. */
const admitted = (organizationId: string, projectIds: readonly string[]): Prisma.Sql => Prisma.sql`
  t.organization_id = ${organizationId}::uuid
  AND t.project_id IN (${uuidList(projectIds)})
  AND t.archived_at IS NULL
  AND EXISTS (
    SELECT 1 FROM projects p
    WHERE p.id = t.project_id AND p.deleted_at IS NULL AND p.channel_root = false
  )
  AND (t.run_id IS NULL OR EXISTS (
    SELECT 1 FROM runs r
    JOIN threads th ON th.id = r.thread_id
    JOIN channels ch ON ch.id = th.channel_id
    WHERE r.id = t.run_id
      AND ch.organization_id = t.organization_id
      AND ch.visibility = 'public'
      AND NOT EXISTS (SELECT 1 FROM agent_mailboxes am WHERE am.channel_id = ch.id)
      AND NOT EXISTS (SELECT 1 FROM run_basis_scopes rbs WHERE rbs.run_id = r.id)
      AND (r.trigger_message_id IS NULL OR (
        NOT EXISTS (SELECT 1 FROM message_basis_scopes mbs WHERE mbs.message_id = r.trigger_message_id)
        AND NOT EXISTS (SELECT 1 FROM message_disclosure_sources mds WHERE mds.message_id = r.trigger_message_id)
      ))
  ))`

/** The ticket text the words arm reads, in the `simple` configuration: no language is assumed. */
const ticketDocument = Prisma.sql`to_tsvector('simple',
  coalesce(t.title, '') || ' ' || coalesce(t.purpose, '') || ' ' || coalesce(t.detail, ''))`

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

/** The first field whose words start with a query word: what the person sees the match in. */
const passageFor = (row: CardRow, terms: readonly string[], exactKey: boolean): SearchPassage | null => {
  if (exactKey && row.external_key) return { text: row.external_key, field: 'external_key', label: null }
  const fields: [SearchPassage['field'], string | null][] = [
    ['title', row.title], ['body', row.purpose], ['body', row.detail], ['external_key', row.external_key],
  ]
  for (const [field, value] of fields) {
    const text = value?.normalize('NFC')
    if (!text) continue
    const lower = text.toLowerCase()
    for (const term of terms) {
      const at = [...lower.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].find((word) => word[0].startsWith(term))?.index
      if (at !== undefined) return { text: excerpt(text, at), field, label: null }
    }
  }
  return null
}

const cardFor = (row: CardRow, exact: boolean, terms: readonly string[], externalKeyMatch: boolean) => {
  const taskType = row.type_id ? TaskTypeSummarySchema.safeParse({
    id: row.type_id, name: row.type_name, systemNameKey: row.type_system_name_key, role: row.type_role,
    color: row.type_color, icon: row.type_icon,
  }) : null
  const board = row.board_name && row.board_is_default === false ? ` · ${row.board_name}` : ''
  const hit: SearchHit<'ticket'> = {
    card: {
      ref: { kind: 'ticket', id: row.id },
      title: (row.title ?? '').slice(0, TITLE_MAX),
      context: `${row.project_name}${board}`.slice(0, TITLE_MAX),
      state: row.status,
      updatedAt: row.updated_at.toISOString(),
      destination: buildEntityPath('ticket', { id: row.id, projectId: row.project_id }),
      visual: taskType?.success ? { type: 'ticket_type', taskType: taskType.data } : null,
    },
    passage: passageFor(row, terms, externalKeyMatch),
    exact,
    basis: { projectId: row.project_id },
  }
  return hit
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

const searchTicketsForViewer = async (
  prisma: PrismaClient,
  viewer: SearchViewer,
  authority: { isOrganizationAdmin: boolean },
  query: GeneratorQuery,
  take: number,
): Promise<{ state: 'searched'; hits: SearchHit<'ticket'>[] }> => {
  const projectIds = await listAccessibleProjectIds(prisma, { ...viewer, ...authority })
  const vector = usableVector(query)
  const exactIds = query.exactIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id))
  if (projectIds.length === 0 || (!query.lexical && !vector && exactIds.length === 0)) {
    return { state: 'searched', hits: [] }
  }
  const where = admitted(viewer.organizationId, projectIds)
  const armLimit = Math.min(Math.max(take * 2, 40), ARM_LIMIT_MAX)
  const text = query.text.toLowerCase()

  // Exact ids and an exactly pasted external key, through the same admission.
  const exactRows = await prisma.$queryRaw<{ id: string; key_match: boolean }[]>(Prisma.sql`
    SELECT t.id, (tel.external_key IS NOT NULL AND lower(tel.external_key) = ${text}) AS key_match
    FROM tasks t
    LEFT JOIN task_external_links tel ON tel.task_id = t.id
    WHERE ${where}
      AND (${exactIds.length > 0 ? Prisma.sql`t.id IN (${uuidList(exactIds)})` : Prisma.sql`FALSE`}
        OR lower(tel.external_key) = ${text})
    ORDER BY t.id
    LIMIT ${take}`)
  const lexicalRows = query.lexical ? await prisma.$queryRaw<ArmRow[]>(Prisma.sql`
    SELECT t.id, t.created_at, t.updated_at,
           row_number() OVER (ORDER BY ts_rank_cd(${ticketDocument}, q) DESC, t.updated_at DESC, t.id)::int AS rank
    FROM tasks t, to_tsquery('simple', ${query.lexical}) q
    WHERE ${where} AND ${ticketDocument} @@ q
    ORDER BY ts_rank_cd(${ticketDocument}, q) DESC, t.updated_at DESC, t.id
    LIMIT ${armLimit}`) : []
  const semanticRows = vector && query.mode === 'hybrid' ? await prisma.$queryRaw<ArmRow[]>(Prisma.sql`
    SELECT t.id, t.created_at, t.updated_at,
           row_number() OVER (ORDER BY te.embedding <=> ${vector}::vector, t.updated_at DESC, t.id)::int AS rank
    FROM tasks t
    JOIN task_embeddings te ON te.task_id = t.id
    WHERE ${where}
      AND te.status = 'indexed' AND te.embedding IS NOT NULL
      AND te.embedding_model = ${query.embeddingModel} AND te.dims = ${EMBEDDING_DIMENSIONS}
      AND 1 - (te.embedding <=> ${vector}::vector) >= ${SEMANTIC_FLOOR}
    ORDER BY te.embedding <=> ${vector}::vector, t.updated_at DESC, t.id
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

  // Authorise again at materialisation: a ticket that left the viewer's reach
  // since the candidate read is simply absent.
  const rows = await prisma.$queryRaw<CardRow[]>(Prisma.sql`
    SELECT t.id, t.title, t.purpose, t.detail, t.status::text AS status, t.updated_at, t.project_id,
           p.name AS project_name, b.name AS board_name, b.is_default AS board_is_default,
           tt.id AS type_id, tt.name AS type_name, tt.system_name_key::text AS type_system_name_key,
           tt.role::text AS type_role, tt.color AS type_color, tt.icon AS type_icon, tel.external_key
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    LEFT JOIN boards b ON b.id = t.board_id
    LEFT JOIN task_types tt ON tt.id = t.type_id
    LEFT JOIN task_external_links tel ON tel.task_id = t.id
    WHERE t.id IN (${uuidList(order)}) AND ${where}`)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const terms = searchTerms(query.text)
  return {
    state: 'searched',
    hits: order.flatMap((id) => {
      const row = byId.get(id)
      return row ? [cardFor(row, exactIdSet.has(id), terms, keyMatches.has(id))] : []
    }),
  }
}
