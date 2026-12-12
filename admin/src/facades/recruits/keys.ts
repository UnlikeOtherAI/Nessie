// Nessie recruit cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

const recruitsRoot = ['recruits'] as const

export const recruitKeys = {
  all: recruitsRoot,
  // The shelf: each recruit and whether the selected team already has it.
  list: [...recruitsRoot, 'list'] as const,
  // A hired agent's setup list, read live; it is refetched whenever About mounts.
  setup: (agentId?: string) => [...recruitsRoot, 'setup', agentId ?? null] as const,
}
