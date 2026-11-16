import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AGENT_STORE_CATEGORIES,
  AgentStoreCategorySchema,
  type AgentStoreAudience,
  type AgentStoreCategory,
  type AgentStoreCategoryCount,
  type AgentStoreListQuery,
  type AgentStoreListResponse,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { agentListingVisibleWhere, agentStoreViewerOf } from '../visibility.js'
import { LISTING_RECORD_SELECT, presentListingSummary, type ListingRecordRow } from './presenter.js'
import { listingsInstalledInTeam } from './reader.js'
import { searchAgentListings } from './search.js'

/**
 * The store's catalogue read, in the app catalogue's shape
 * (`packages/mcp-manage/src/apps/app-store-list.ts`): with no category a
 * shelf per category, with one that shelf's page, with a query the ranked top
 * results. Every branch composes `agentListingVisibleWhere` under `AND`; the
 * counts are SQL aggregates over the unsliced set, so the screen filters
 * nothing and re-sorts nothing.
 */

/** Two rows on the widest grid. */
export const AGENT_STORE_SHELF_LIMIT = 12
export const AGENT_STORE_PAGE_LIMIT = 48
export const AGENT_STORE_PAGE_LIMIT_MAX = 100
export const AGENT_STORE_SEARCH_LIMIT = 100

/** A total order, so an `OFFSET` never repeats or skips a row between pages. */
const SHELF_ORDER: Prisma.AgentListingOrderByWithRelationInput[] = [{ name: 'asc' }, { id: 'asc' }]

const and = (...clauses: Prisma.AgentListingWhereInput[]): Prisma.AgentListingWhereInput => ({ AND: clauses })

/** Categories in their fixed order, empty ones left out: a filter leading to an empty grid is not offered. */
const toCategoryCounts = (counts: ReadonlyMap<AgentStoreCategory, number>): AgentStoreCategoryCount[] =>
  AGENT_STORE_CATEGORIES.flatMap((category) => {
    const count = counts.get(category) ?? 0
    return count > 0 ? [{ category, count }] : []
  })

const countCategories = async (
  prisma: PrismaClient,
  where: Prisma.AgentListingWhereInput,
): Promise<AgentStoreCategoryCount[]> => {
  const groups = await prisma.agentListing.groupBy({ by: ['category'], where, _count: { _all: true } })
  return toCategoryCounts(new Map(groups.map((group) => [
    AgentStoreCategorySchema.parse(group.category),
    group._count._all,
  ])))
}

/** Visible to this reader per audience, before any narrowing: the strip's own counts. */
const countAudiences = async (
  prisma: PrismaClient,
  visible: Prisma.AgentListingWhereInput,
): Promise<AgentStoreListResponse['audienceCounts']> => {
  const groups = await prisma.agentListing.groupBy({ by: ['audience'], where: visible, _count: { _all: true } })
  const count = (audience: AgentStoreAudience): number =>
    groups.find((group) => group.audience === audience)?._count._all ?? 0
  return {
    all: groups.reduce((total, group) => total + group._count._all, 0),
    global: count('global'),
    organization: count('organization'),
    team: count('team'),
  }
}

type Page = { categories: AgentStoreCategoryCount[]; rows: ListingRecordRow[] }

const loadShelves = async (prisma: PrismaClient, where: Prisma.AgentListingWhereInput): Promise<Page> => {
  const categories = await countCategories(prisma, where)
  const shelves = await Promise.all(categories.map((entry) => prisma.agentListing.findMany({
    orderBy: SHELF_ORDER,
    select: LISTING_RECORD_SELECT,
    take: AGENT_STORE_SHELF_LIMIT,
    where: and(where, { category: entry.category }),
  })))
  return { categories, rows: shelves.flat() }
}

const loadCategoryPage = async (
  prisma: PrismaClient,
  where: Prisma.AgentListingWhereInput,
  category: AgentStoreCategory,
  query: AgentStoreListQuery,
): Promise<Page> => {
  const [categories, rows] = await Promise.all([
    countCategories(prisma, where),
    prisma.agentListing.findMany({
      orderBy: SHELF_ORDER,
      select: LISTING_RECORD_SELECT,
      skip: query.offset ?? 0,
      take: Math.min(query.limit ?? AGENT_STORE_PAGE_LIMIT, AGENT_STORE_PAGE_LIMIT_MAX),
      where: and(where, { category }),
    }),
  ])
  return { categories, rows }
}

/**
 * Ranked by Postgres; the hydration re-applies the same visibility clause the
 * ids came from, so the store's rule holds on the last read as on the first.
 */
const loadSearchPage = async (
  prisma: PrismaClient,
  where: Prisma.AgentListingWhereInput,
  input: {
    actor: AuthorizedActionContext
    audience: AgentStoreAudience | null
    category?: AgentStoreCategory
    text: string
    limit?: number
    offset?: number
  },
): Promise<Page> => {
  const found = await searchAgentListings(prisma, {
    audience: input.audience,
    ...(input.category ? { category: input.category } : {}),
    // A page of ranked matches; the next one starts where this one ended.
    limit: Math.min(input.limit ?? AGENT_STORE_SEARCH_LIMIT, AGENT_STORE_SEARCH_LIMIT),
    offset: input.offset ?? 0,
    query: input.text,
    viewer: agentStoreViewerOf(input.actor),
  })
  const categories = toCategoryCounts(found.countsByCategory)
  if (found.ids.length === 0) return { categories, rows: [] }
  const rows = await prisma.agentListing.findMany({
    select: LISTING_RECORD_SELECT,
    where: and(where, { id: { in: found.ids } }),
  })
  const byId = new Map(rows.map((row) => [row.id, row]))
  return { categories, rows: found.ids.flatMap((id) => byId.get(id) ?? []) }
}

/** `GET /api/agent-store/listings`. */
export const listAgentListings = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  query: AgentStoreListQuery,
): Promise<AgentStoreListResponse> => {
  const viewer = agentStoreViewerOf(actor)
  const visible = agentListingVisibleWhere(viewer)
  const audience = query.audience === 'all' ? null : query.audience
  // The audience strip narrows on the server; the category narrows the slice
  // only, so the counts beside it still describe every category.
  const narrowed = audience === null ? visible : and(visible, { audience })
  const text = query.query?.trim() ?? ''
  const [audienceCounts, page] = await Promise.all([
    countAudiences(prisma, visible),
    text.length > 0
      ? loadSearchPage(prisma, narrowed, {
        actor, audience, ...(query.category ? { category: query.category } : {}), text,
        ...(query.limit ? { limit: query.limit } : {}), ...(query.offset ? { offset: query.offset } : {}),
      })
      : query.category
        ? loadCategoryPage(prisma, narrowed, query.category, query)
        : loadShelves(prisma, narrowed),
  ])
  const installed = await listingsInstalledInTeam(prisma, actor, page.rows.map((row) => row.id))
  return {
    audienceCounts,
    categories: page.categories,
    listings: page.rows.map((row) => presentListingSummary(row, { installedHere: installed.has(row.id) })),
  }
}
