// Automatic team membership cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

const all = ['automatic-membership'] as const

// Automatic team access after sign-in. Scoped by surface, because the
// organisation and team reads return different subsets of the same shape, and
// a team's read by the team it names: each team's rules are their own entry.
export const automaticMembershipKeys = {
  all,
  forScope: (scope: 'organization' | 'team', teamId?: string) =>
    (teamId ? [...all, scope, teamId] as const : [...all, scope] as const),
}
