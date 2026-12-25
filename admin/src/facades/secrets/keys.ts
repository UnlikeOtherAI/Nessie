// Secret cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

const root = ['secrets'] as const
export const secretKeys = {
  all: root,
  visible: (user?: string, organization?: string, team?: string | null) =>
    [...root, 'visible', user, organization, team] as const,
}
