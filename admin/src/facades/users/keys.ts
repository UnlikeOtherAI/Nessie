// User cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const userKeys = {
  all: ['users'] as const,
  display: ['users', 'display'] as const,
  navigation: ['users', 'navigation'] as const,
  avatarRevision: (id: string) => ['users', id, 'avatar-revision'] as const,
}

/**
 * The people read model (`GET /api/people`): the organisation's roster or one
 * team's. `usePagedList` appends the status and the page; the scope and the
 * team are part of the key so two rosters never share a cache entry.
 */
export const peopleKeys = {
  all: ['people'] as const,
  roster: (scope: 'organization' | 'team', teamId: string | null) =>
    ['people', 'roster', scope, teamId] as const,
}
