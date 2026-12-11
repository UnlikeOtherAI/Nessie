import { Prisma, type PrismaClient } from '@prisma/client'
import { buildLexicalTsQuery, lexicalCoverageTerms } from '@nessie/retrieval'
import { AgentStoreCategorySchema, type AgentStoreAudience, type AgentStoreCategory } from '@nessie/schemas'

import { agentListingVisibleSql, type AgentStoreReader } from '../visibility.js'

/**
 * The store's one search box, ranked and sliced in Postgres — the app
 * catalogue's search (`packages/mcp-manage/src/apps/app-search.ts`) on the
 * listings table.
 *
 * - The candidate set is never materialised here: visibility is compiled into
 *   the ranking query by `agentListingVisibleSql`, the twin of
 *   `agentListingVisibleWhere` built from the same arms, and the `LIMIT` is
 *   applied there.
 * - The shared lexical builder (`buildLexicalTsQuery` in `'any'` mode) makes
 *   every Unicode word a safe prefix, so a half-typed word narrows without a
 *   separate prefix term. Each word is tested with the dictionaries the
 *   trigger wrote the vector with (`agent_listings_search_vector_refresh`):
 *   `simple` for the name, role and category, `english` for the prose. A row
 *   matching any word answers, and distinct-word coverage leads `ts_rank_cd`.
 * - Trigram similarity on `lower(name)` (the migration's `gin_trgm_ops` index)
 *   answers a mistyped query, and runs only when the words found nothing.
 *
 * Every value is a bound parameter; the alias and column names are the only
 * raw text.
 */

const LISTING = 'l'

const ALWAYS = Prisma.sql`TRUE`

const audienceNarrowing = (audience: AgentStoreAudience | null): Prisma.Sql =>
  audience === null ? ALWAYS : Prisma.sql`l."audience" = ${audience}::"AgentListingAudience"`

type SearchInput = {
  audience: AgentStoreAudience | null
  query: string
  viewer: AgentStoreReader
}

const fullTextMatches = (input: SearchInput, lexical: string, terms: readonly string[]): Prisma.Sql => Prisma.sql`
  SELECT l."id",
         l."category",
         (SELECT count(*) FROM unnest(${terms}::text[]) AS w(term)
           WHERE l."search_vector" @@ to_tsquery('simple', w.term)
              OR l."search_vector" @@ to_tsquery('english', w.term))::int AS coverage,
         ts_rank_cd(l."search_vector", tsq.q)::float8 AS rank,
         lower(l."name") AS sort_name
  FROM "agent_listings" l
  CROSS JOIN LATERAL (
    SELECT to_tsquery('simple', ${lexical}) || to_tsquery('english', ${lexical}) AS q
  ) tsq
  WHERE ${agentListingVisibleSql(input.viewer, LISTING)}
    AND ${audienceNarrowing(input.audience)}
    AND l."search_vector" @@ tsq.q
`

const trigramMatches = (input: SearchInput): Prisma.Sql => Prisma.sql`
  SELECT l."id",
         l."category",
         0::int AS coverage,
         similarity(lower(l."name"), ${input.query})::float8 AS rank,
         lower(l."name") AS sort_name
  FROM "agent_listings" l
  WHERE ${agentListingVisibleSql(input.viewer, LISTING)}
    AND ${audienceNarrowing(input.audience)}
    AND lower(l."name") % ${input.query}
`

export type AgentListingSearchOptions = SearchInput & {
  /** Narrows the slice only; the counts still describe every category. */
  category?: AgentStoreCategory
  limit: number
}

export type AgentListingSearchResult = {
  /** In the server's order, already cut to `limit`. */
  ids: string[]
  /** Totals over the whole match set, before the category narrowing or the limit. */
  countsByCategory: Map<AgentStoreCategory, number>
}

type MatchedRow = { id: string }
type CategoryRow = { category: string; total: number }

const runLane = async (
  prisma: PrismaClient,
  matches: Prisma.Sql,
  options: AgentListingSearchOptions,
): Promise<AgentListingSearchResult> => {
  const category = options.category === undefined ? ALWAYS : Prisma.sql`m."category" = ${options.category}`
  const [ids, counts] = await Promise.all([
    prisma.$queryRaw<MatchedRow[]>(Prisma.sql`
      WITH matched AS (${matches})
      SELECT m."id"::text AS id
      FROM matched m
      WHERE ${category}
      ORDER BY m."coverage" DESC, m."rank" DESC, m."sort_name" ASC, m."id" ASC
      LIMIT ${options.limit}
    `),
    prisma.$queryRaw<CategoryRow[]>(Prisma.sql`
      WITH matched AS (${matches})
      SELECT m."category" AS category, count(*)::int AS total
      FROM matched m
      GROUP BY m."category"
    `),
  ])
  return {
    countsByCategory: new Map(counts.map((row) => [AgentStoreCategorySchema.parse(row.category), row.total])),
    ids: ids.map((row) => row.id),
  }
}

/** Word matches first; trigram only when the words found nothing at all. */
export const searchAgentListings = async (
  prisma: PrismaClient,
  options: AgentListingSearchOptions,
): Promise<AgentListingSearchResult> => {
  const query = options.query.trim()
  if (query.length === 0) return { countsByCategory: new Map(), ids: [] }
  const input = { ...options, query }
  const lexical = buildLexicalTsQuery(query, 'any')
  if (lexical !== null) {
    const fullText = await runLane(prisma, fullTextMatches(input, lexical, lexicalCoverageTerms(lexical)), input)
    // Read off the unsliced totals, so a category that excludes every hit does
    // not summon the fuzzy lane.
    if (fullText.countsByCategory.size > 0) return fullText
  }
  return runLane(prisma, trigramMatches(input), input)
}
