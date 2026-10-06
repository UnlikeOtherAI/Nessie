import type {
  AgentListingCounts,
  AgentListingSummary,
  AgentStoreAudience,
  AgentStoreAudienceFilter,
  AgentStoreCategory,
  AgentStoreCategoryCount,
} from '@nessie/schemas'

/**
 * How the Agent Store arranges what the server sent: the shelves, what a card
 * says an agent knows, which trust mark it wears and which "nothing" an empty
 * grid is. Shaping is local; every count is the server's.
 *
 * Plan: docs/plans/2026-10-05-agent-store/04-ui.md.
 */

export const AGENT_STORE_PATH = '/admin/agent-store'
export const AGENT_STORE_REVIEW_PATH = '/admin/advanced/agent-store-review'

export const agentListingHref = (slug: string): string =>
  `${AGENT_STORE_PATH}/${encodeURIComponent(slug)}`

export const agentPublishHref = (agentId: string): string =>
  `/admin/agents/${encodeURIComponent(agentId)}/publish`

export const agentStoreSubmissionHref = (versionId: string): string =>
  `${AGENT_STORE_REVIEW_PATH}/${encodeURIComponent(versionId)}`

export const AGENT_STORE_VIEWS = ['browse', 'yours'] as const
export type AgentStoreView = (typeof AGENT_STORE_VIEWS)[number]

export const AGENT_STORE_AUDIENCE_ORDER: readonly AgentStoreAudienceFilter[] = [
  'all', 'global', 'organization', 'team',
]

/** A search shorter than this is not a search; the shelves stay. */
export const AGENT_STORE_SEARCH_MIN_LENGTH = 2
export const isAgentStoreSearchActive = (query: string): boolean =>
  query.trim().length >= AGENT_STORE_SEARCH_MIN_LENGTH

/** The server's cap on a ranked result list. */
export const AGENT_STORE_SEARCH_LIMIT = 100

// ─── Trust ──────────────────────────────────────────────────────────────────

/**
 * What stands behind a listing, from its audience alone: a public listing was
 * read by a super-admin; anything narrower was only checked automatically.
 */
export type ListingTrust = 'reviewed' | 'pending' | 'organization' | 'team' | 'none'

export const listingTrust = (audience: AgentStoreAudience | null): ListingTrust => {
  if (audience === 'global') return 'reviewed'
  if (audience === 'organization') return 'organization'
  if (audience === 'team') return 'team'
  return 'none'
}

/**
 * The trust mark of a listing read in full. A public version nobody at Nessie
 * has read yet — a submission, as its reviewer sees it — is `pending`: the mark
 * says "Reviewed" only once that is true.
 */
export const listingDetailTrust = (listing: {
  audience: AgentStoreAudience | null
  checks: { reviewedAt: string | null }
}): ListingTrust =>
  listing.audience === 'global' && listing.checks.reviewedAt === null ? 'pending' : listingTrust(listing.audience)

// ─── What it knows ──────────────────────────────────────────────────────────

export type ListingCountPart = {
  count: number
  kind: 'procedures' | 'examples' | 'lessons' | 'documents'
}

/**
 * A card's one line about what the agent knows: procedures, examples, lessons,
 * documents — in that order, zeros left out. Empty means "Instructions only".
 */
export const listingCountParts = (counts: AgentListingCounts): ListingCountPart[] =>
  ([
    { count: counts.procedures, kind: 'procedures' },
    { count: counts.examples, kind: 'examples' },
    { count: counts.lessons, kind: 'lessons' },
    { count: counts.documents, kind: 'documents' },
  ] satisfies ListingCountPart[]).filter((part) => part.count > 0)

/** Everything a version carries beyond its two instruction documents. */
export const listingLearnedTotal = (counts: AgentListingCounts): number =>
  counts.procedures + counts.examples + counts.lessons

export const listingInitials = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const first = words[0]?.[0] ?? ''
  const second = words.length > 1 ? words[words.length - 1]?.[0] ?? '' : words[0]?.[1] ?? ''
  return `${first}${second}`.toUpperCase() || '?'
}

// ─── Shelves ────────────────────────────────────────────────────────────────

export type AgentStoreShelfModel = {
  category: AgentStoreCategory
  /** The slice the server sent for this shelf — never the whole shelf. */
  listings: AgentListingSummary[]
  /** Listings on this shelf under the active narrowing, counted in SQL. */
  total: number
}

/**
 * One shelf per category the server counted, in the taxonomy's fixed order
 * (the order `categories` arrives in). The counts decide which shelves exist,
 * not the cards: a category whose page has not arrived is still a shelf.
 */
export const buildAgentStoreShelves = (
  listings: readonly AgentListingSummary[],
  categories: readonly AgentStoreCategoryCount[],
): AgentStoreShelfModel[] =>
  categories
    .filter((entry) => entry.count > 0)
    .map((entry) => ({
      category: entry.category,
      listings: listings.filter((listing) => listing.category === entry.category),
      total: entry.count,
    }))

export const visibleAgentStoreShelves = (
  shelves: readonly AgentStoreShelfModel[],
  activeCategory: AgentStoreCategory | null,
): AgentStoreShelfModel[] =>
  activeCategory ? shelves.filter((shelf) => shelf.category === activeCategory) : [...shelves]

export const agentStoreMatchTotal = (categories: readonly AgentStoreCategoryCount[]): number =>
  categories.reduce((sum, entry) => sum + entry.count, 0)

export const shelfOffersShowAll = (shelf: AgentStoreShelfModel, pageSize: number): boolean =>
  shelf.total > Math.min(pageSize, shelf.listings.length)

export const shelfVisibleListings = (
  shelf: AgentStoreShelfModel,
  pageSize: number,
  expanded: boolean,
): AgentListingSummary[] => (expanded ? shelf.listings : shelf.listings.slice(0, pageSize))

// ─── Empty grid ─────────────────────────────────────────────────────────────

/**
 * Which nothing this is. Each has its own sentence and its own way out, and
 * `query` is the query the rendered response answers — never the one in flight.
 */
export type AgentStoreEmptyKind = 'nothing' | 'query' | 'global' | 'organization' | 'team' | 'category'

export const agentStoreEmptyKind = (input: {
  audience: AgentStoreAudienceFilter
  category: AgentStoreCategory | null
  query: string
  /** Everything visible to this reader, before any narrowing. */
  totalVisible: number
}): AgentStoreEmptyKind => {
  if (input.totalVisible === 0) return 'nothing'
  if (input.query.trim().length > 0) return 'query'
  if (input.category) return 'category'
  if (input.audience !== 'all') return input.audience
  return 'nothing'
}
