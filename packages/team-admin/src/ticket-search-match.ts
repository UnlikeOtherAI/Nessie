import { Prisma, type PrismaClient } from '@prisma/client'
import type { TeamViewer } from '@nessie/db'
import { buildLexicalTsQuery, lexicalCoverageTerms, normalizeSearchText, parseExactReferences } from '@nessie/retrieval'
import { searchSafeRunSql } from '@nessie/runtime'
import { parseTicketReference } from '@nessie/schemas'

/**
 * What a ticket's text is, and who may match it: the one text matcher behind
 * ticket search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * The ranked shared search (`ticket-search-generator.ts`) and the structural
 * ticket list (`searchProjectTasks`, behind `ticket_search`,
 * `nessie_task_search`, `GET /api/v1/tasks/search` and the pickers) both read
 * these fragments, so a ticket matches the same words wherever it is looked
 * for. Every fragment carries the admission in its own `WHERE`, before any
 * ordering or limit. An agent or MCP search matches any word and ranks by
 * distinct-word coverage; a person typing into a picker keeps every word
 * required.
 */

/** Admission for one ticket row `t`; the caller has decided `projectIds` for this viewer and team. */
export type TicketAdmission = {
  organizationId: string
  /** The selected team: a run-derived ticket's room must be a live ordinary public room of this team. */
  teamId: string
  /** Who is searching: a guest of the team finds only their projects' rooms. */
  viewer: TeamViewer
  projectIds: readonly string[]
  /** Archived tickets only for a list that asks for them; the shared search never does. */
  includeArchived: boolean
}

export const uuidList = (ids: readonly string[]): Prisma.Sql =>
  Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The viewer's projects in the selected team, a live project with a board
 * doorway, and — for a ticket a run derived — `searchSafeRunSql`: a live,
 * standard, non-system public room of the same team (never a DM, a system
 * room or a sibling team's room, whatever its stored visibility), no agent
 * mailbox behind it, and no basis on the run or its trigger. A hidden ticket
 * never takes a place in any arm.
 */
export const admittedTicket = (admission: TicketAdmission): Prisma.Sql => Prisma.sql`
  t.organization_id = ${admission.organizationId}::uuid
  AND t.project_id IN (${uuidList(admission.projectIds)})
  ${admission.includeArchived ? Prisma.empty : Prisma.sql`AND t.archived_at IS NULL`}
  AND EXISTS (
    SELECT 1 FROM projects p
    WHERE p.id = t.project_id AND p.deleted_at IS NULL AND p.channel_root = false
  )
  AND (t.run_id IS NULL OR EXISTS (
    SELECT 1 FROM runs r
    JOIN threads th ON th.id = r.thread_id
    JOIN channels ch ON ch.id = th.channel_id
    WHERE r.id = t.run_id
      AND ${searchSafeRunSql({
        run: Prisma.sql`r`,
        channel: Prisma.sql`ch`,
        organizationId: Prisma.sql`t.organization_id`,
        teamId: admission.teamId,
        viewer: admission.viewer,
      })}
  ))`

/**
 * Title, purpose and detail in the `simple` configuration: no language is
 * assumed. Identical to the `tasks_search_document_simple_idx` expression.
 */
export const ticketDocument = Prisma.sql`to_tsvector('simple',
  coalesce(t.title, '') || ' ' || coalesce(t.purpose, '') || ' ' || coalesce(t.detail, ''))`

/**
 * Custom field values that hold text or a number. Identical to the
 * `tasks_field_values_search_idx` expression. Choices are option ids and are
 * matched by their labels instead; a person field is not searched, because
 * names are UOA's and Nessie keeps no copy.
 */
export const fieldDocument = Prisma.sql`jsonb_to_tsvector('simple', t.field_values, '["string", "numeric"]')`

/** Where a ticket's words matched, best explained first. */
export const TICKET_MATCH_SOURCES = ['ticket', 'comment', 'field', 'option'] as const
export type TicketMatchSource = (typeof TICKET_MATCH_SOURCES)[number]

/**
 * Every admitted ticket whose words match, once per place they match:
 * `id, created_at, updated_at, score, priority, source, source_id`. A
 * comment's audience is its ticket's (there is no comment audience, and a
 * narrower-audience provider comment is never imported), so every reader of
 * the ticket may match it; a deleted comment never matches. `coverage` is how
 * many distinct query words that place holds; the words are any-of, so a place
 * with every word outranks one with some.
 */
export const ticketWordMatches = (admission: TicketAdmission, lexical: string): Prisma.Sql => {
  const where = admittedTicket(admission)
  const terms = lexicalCoverageTerms(lexical)
  const coverage = (vector: Prisma.Sql): Prisma.Sql => Prisma.sql`(
    SELECT count(*) FROM unnest(${terms}::text[]) AS w(term) WHERE ${vector} @@ to_tsquery('simple', w.term))`
  return Prisma.sql`
    SELECT t.id, t.created_at, t.updated_at, ts_rank_cd(${ticketDocument}, q) AS score, 0 AS priority,
           'ticket'::text AS source, NULL::uuid AS source_id, ${coverage(ticketDocument)} AS coverage
    FROM tasks t, to_tsquery('simple', ${lexical}) q
    WHERE ${where} AND ${ticketDocument} @@ q
    UNION ALL
    SELECT t.id, t.created_at, t.updated_at, ts_rank_cd(c.search_vector, q), 1, 'comment', c.id,
           ${coverage(Prisma.sql`c.search_vector`)}
    FROM tasks t
    JOIN task_comments c ON c.task_id = t.id
    CROSS JOIN to_tsquery('simple', ${lexical}) q
    WHERE ${where} AND c.deleted_at IS NULL AND c.search_vector @@ q
    UNION ALL
    SELECT t.id, t.created_at, t.updated_at, ts_rank_cd(${fieldDocument}, q), 2, 'field', NULL,
           ${coverage(fieldDocument)}
    FROM tasks t, to_tsquery('simple', ${lexical}) q
    WHERE ${where} AND ${fieldDocument} @@ q
    UNION ALL
    SELECT t.id, t.created_at, t.updated_at, ts_rank_cd(to_tsvector('simple', o.label), q), 3, 'option', d.id,
           ${coverage(Prisma.sql`to_tsvector('simple', o.label)`)}
    FROM task_field_definitions d
    CROSS JOIN LATERAL jsonb_to_recordset(d.options) AS o(id text, label text)
    CROSS JOIN to_tsquery('simple', ${lexical}) q
    JOIN tasks t ON t.project_id = d.project_id
      AND t.field_values @> jsonb_build_object(d.id::text,
        CASE WHEN d.type = 'multi_select' THEN jsonb_build_array(o.id) ELSE to_jsonb(o.id) END)
    WHERE d.project_id IN (${uuidList(admission.projectIds)})
      AND d.type IN ('select', 'multi_select')
      AND to_tsvector('simple', coalesce(o.label, '')) @@ q
      AND ${where}`
}

/** `ERP-42` names one project's ticket; `42` and `#42` name that number in every project searched. */
const ticketNumberMatch = (text: string): Prisma.Sql => {
  const reference = parseTicketReference(text)
  if (!reference) return Prisma.sql`FALSE`
  return reference.abbreviation
    ? Prisma.sql`(t.number = ${reference.number} AND EXISTS (
        SELECT 1 FROM projects kp WHERE kp.id = t.project_id AND kp.abbreviation = ${reference.abbreviation}))`
    : Prisma.sql`t.number = ${reference.number}`
}

/** Ids named exactly, a ticket's own number or key, and an exactly pasted provider key: `id, key_match`. */
export const ticketExactMatches = (
  admission: TicketAdmission,
  exactIds: readonly string[],
  text: string,
): Prisma.Sql => Prisma.sql`
  SELECT t.id, (tel.external_key IS NOT NULL AND lower(tel.external_key) = ${text.toLowerCase()}) AS key_match
  FROM tasks t
  LEFT JOIN task_external_links tel ON tel.task_id = t.id
  WHERE ${admittedTicket(admission)}
    AND (${exactIds.length > 0 ? Prisma.sql`t.id IN (${uuidList(exactIds)})` : Prisma.sql`FALSE`}
      OR ${ticketNumberMatch(text)}
      OR lower(tel.external_key) = ${text.toLowerCase()})`

/** Only well-formed ids reach a `::uuid` cast; anything else answers as a missing id does. */
export const ticketExactIds = (ids: readonly string[]): string[] => ids.filter((id) => UUID.test(id))

export type TicketTextMatch = { id: string; coverage: number }

/**
 * Every admitted ticket the text matches, with its distinct-word coverage (the
 * best arm's, as in `ticket-search-generator.ts`; an exact id or key leads).
 * In `'all'` mode every remaining word is a required prefix, for a picker the
 * person narrows by typing; in `'any'` mode at least one word matches and the
 * caller orders by `coverage` first.
 */
export const listTicketTextMatches = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  admission: TicketAdmission,
  rawText: string,
  mode: 'any' | 'all' = 'all',
): Promise<TicketTextMatch[]> => {
  const text = normalizeSearchText(rawText)
  const exact = parseExactReferences(text)
  const exactIds = ticketExactIds([...exact.anyKind, ...(exact.byKind.ticket ?? [])])
  const lexical = buildLexicalTsQuery(exact.remainder, mode)
  if (admission.projectIds.length === 0 || !text) return []
  const exactCoverage = lexicalCoverageTerms(lexical).length + 1
  const rows = await prisma.$queryRaw<TicketTextMatch[]>(Prisma.sql`
    SELECT m.id::text AS id, max(m.coverage)::int AS coverage FROM (
      SELECT e.id, ${exactCoverage} AS coverage FROM (${ticketExactMatches(admission, exactIds, text)}) e
      ${lexical ? Prisma.sql`UNION ALL SELECT w.id, w.coverage FROM (${ticketWordMatches(admission, lexical)}) w` : Prisma.empty}
    ) m
    GROUP BY m.id`)
  return rows
}
