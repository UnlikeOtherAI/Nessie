// Agent Store cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

const agentStoreRoot = ['agent-store'] as const

export const agentStoreKeys = {
  all: agentStoreRoot,
  // The facade normalises before it calls this, so each field is spelled one
  // way by the time it reaches the key.
  list: (filters: { audience: string; category?: string; offset?: number; query?: string }) =>
    [
      ...agentStoreRoot,
      'list',
      filters.query ?? '',
      filters.category ?? null,
      filters.audience,
      filters.offset ?? 0,
    ] as const,
  // "Show all" walks one category's own pages under the audience narrowing.
  shelf: (category: string, audience: string) => [...agentStoreRoot, 'shelf', category, audience] as const,
  // "Load more" under search results walks the ranked matches after the first page.
  searchPages: (query: string, audience: string, category: string | null) =>
    [...agentStoreRoot, 'search-pages', query, audience, category] as const,
  detail: (slug?: string) => [...agentStoreRoot, 'detail', slug ?? null] as const,
  items: (slug?: string) => [...agentStoreRoot, 'items', slug ?? null] as const,
  itemText: (slug?: string, itemId?: string) =>
    [...agentStoreRoot, 'item-text', slug ?? null, itemId ?? null] as const,
  installPlan: (slug?: string) => [...agentStoreRoot, 'install-plan', slug ?? null] as const,
  mine: [...agentStoreRoot, 'mine'] as const,
  publishableAgents: [...agentStoreRoot, 'publishable-agents'] as const,
  // The publish picker's first page for one search; under the family above.
  publishableAgentsSearch: (query: string) => [...agentStoreRoot, 'publishable-agents', query] as const,
  // One agent's relation to the store (publishing and origin), and what of it could travel.
  publication: (agentId?: string) => [...agentStoreRoot, 'publication', agentId ?? null] as const,
  inventory: (agentId?: string) => [...agentStoreRoot, 'inventory', agentId ?? null] as const,
  version: (versionId?: string) => [...agentStoreRoot, 'version', versionId ?? null] as const,
  // `revision` is the item's state as the version read reports it, so an item
  // that was re-checked is re-read rather than served from before the check.
  versionItem: (versionId?: string, itemId?: string, revision?: string) =>
    [...agentStoreRoot, 'version-item', versionId ?? null, itemId ?? null, revision ?? null] as const,
  // The review queue and its submissions are a super-admin's; they still
  // refresh with the family, so an approval reaches the store's own reads.
  review: (status: string) => [...agentStoreRoot, 'review', status] as const,
  submission: (versionId?: string) => [...agentStoreRoot, 'submission', versionId ?? null] as const,
  submissionItem: (versionId?: string, itemId?: string) =>
    [...agentStoreRoot, 'submission-item', versionId ?? null, itemId ?? null] as const,
}
