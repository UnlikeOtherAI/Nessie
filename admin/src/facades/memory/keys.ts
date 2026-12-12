// Memory cache keys (docs/standards/agent-memories.md). The rules every
// keys.ts answers to are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts. Each team generation owns its own query
// client, so a team switch never reads another team's memories from here.

export const memoryKeys = {
  all: ['memory'] as const,
  /** This Nessie's memory service connection, as the viewer sees it. */
  connection: ['memory', 'connection'] as const,
  /** Everything about one agent's memories; invalidated after an edit or a forget. */
  agent: (agentId: string) => ['memory', 'agent', agentId] as const,
  settings: (agentId: string) => ['memory', 'agent', agentId, 'settings'] as const,
  list: (agentId: string, scope: string, query: string, store = 'remember') => ['memory', 'agent', agentId, 'list', scope, query, store] as const,
  detail: (agentId: string, revisionId: string) => ['memory', 'agent', agentId, 'detail', revisionId] as const,
}
