// Related-entity cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const relatedKeys = {
  all: ['related'] as const,
  // One group of one thing, a page at a time. A ticket link, a conversation
  // ticket or a presented list changing refreshes every open panel through the root.
  group: (kind: string, id: string, group: string) => ['related', kind, id, group] as const,
}
