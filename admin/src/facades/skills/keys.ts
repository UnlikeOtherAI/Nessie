// Skills directory cache keys. The rules every keys.ts answers to — a family
// root that prefixes its members, and no key spelled as a literal at a call
// site — are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const skillKeys = {
  all: ['skills'] as const,
  list: (source: string) => ['skills', 'list', source] as const,
  detail: (skillId?: string) => ['skills', 'detail', skillId] as const,
  // An agent's switches are a child of the family: a skill's archive or a
  // rename reaches every Access tab through one invalidation.
  agent: (agentId?: string) => ['skills', 'agent', agentId] as const,
}
