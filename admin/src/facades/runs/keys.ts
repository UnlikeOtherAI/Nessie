// Run cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const runKeys = {
  all: ['runs'] as const,
  active: ['runs', 'active'] as const,
  startedBy: (generation: string, runId: string) => ['runs', 'started-by', generation, runId] as const,
}
