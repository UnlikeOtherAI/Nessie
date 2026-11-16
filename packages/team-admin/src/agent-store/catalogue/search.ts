import { Prisma, type PrismaClient } from '@prisma/client'
import { AgentStoreCategorySchema, type AgentStoreAudience, type AgentStoreCategory } from '@nessie/schemas'

import { agentListingVisibleSql, type AgentStoreViewer } from '../visibility.js'

/**
 * The store's one search box, ranked and sliced in Postgres — the app
 * catalogue's search (`packages/mcp-manage/src/apps/app-search.ts`) on the
 * listings table.
 *
 * - The candidate set is never materialised here: visibility is compiled into
 *   the ranking query by `agentListingVisibleSql`, the twin of
 *   `agentListingVisibleWhere` built from the same arms, and the `LIMIT` is
 *   applied there.
 * - The query uses the dictionaries the trigger wrote the vector with
 *   (`agent_listings_search_vector_refresh`): `simple` for the name, role and
 *   category, `english` for the prose — so it asks
 *   `websearch_to_tsquery('simple', q) || plainto_tsquery('english', q)`, plus
 *   a whitelisted prefix lexeme so a half-typed word narrows.
 * - Trigram similarity on `lower(name)` (the migration's `gin_trgm_ops` index)
 *   answers a mistyped query, and runs only when the words found nothing.
 *
 * Every value is a bound parameter; the alias and column names are the only
 * raw text.
 */

const LISTING = 'l'

const ALWAYS = Prisma.sql`TRUE`

/** The last word as a safe prefix lexeme, or nothing: whitelisted rather than escaped, as the app search does. */
const prefixTerm = (query: string): Prisma.Sql => {
  const lastWord = query.split(/\s+/).pop() ?? ''
  const safe = lastWord.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/-+$/g, '')
  return safe.length > 0 ? Prisma.sql`|| to_tsquery('simple', ${`${safe}:*`})` : Prisma.empty
}

const audienceNarrowing = (audience: AgentStoreAudience | null): Prisma.Sql =>
  audience === null ? ALWAYS : Prisma.sql`l."audience" = ${audience}::"AgentListingAudience"`

type SearchInput = {
  audience: AgentStoreAudience | null
  query: string
  viewer: AgentStoreViewer
}

const fullTextMatches = (input: SearchInput): Prisma.Sql => Prisma.sql`
  SELECT l."id",
         l."category",
         ts_rank_cd(l."search_vector", tsq.q)::float8 AS rank,
         lower(l."name") AS sort_name
  FROM "agent_listings" l
  CROSS JOIN LATERAL (
    SELECT websearch_to_tsquery('simple', ${input.query})
           || plainto_tsquery('english', ${input.query})
           ${prefixTerm(input.query)} AS q
  ) tsq
  WHERE ${agentListingVisibleSql(input.viewer, LISTING)}
    AND ${audienceNarrowing(input.audience)}
    AND l."search_vector" @@ tsq.q
`

const trigramMatches = (input: SearchInput): Prisma.Sql => Prisma.sql`
  SELECT l."id",
         l."category",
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
  /** How many ranked matches earlier pages already showed. */
  offset?: number
}

export type AgentListingSearchResult = {
  /** In the server's order, the page `offset` and `limit` name. */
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
      ORDER BY m."rank" DESC, m."sort_name" ASC, m."id" ASC
      LIMIT ${options.limit} OFFSET ${options.offset ?? 0}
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
  const fullText = await runLane(prisma, fullTextMatches(input), input)
  // Read off the unsliced totals, so a category that excludes every hit does
  // not summon the fuzzy lane.
  if (fullText.countsByCategory.size > 0) return fullText
  return runLane(prisma, trigramMatches(input), input)
}
