// Accounts cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const accountKeys = {
  all: ['accounts'] as const,
  diagnosticCapability: ['accounts', 'diagnostic-capability'] as const,
  /** `me`, `organisation` or `team:<id>` — the accounts read's own names. */
  list: (scope: string) => ['accounts', 'list', scope] as const,
  detail: (accountId: string) => ['accounts', 'detail', accountId] as const,
  mailAutomationAll: ['accounts', 'mail-automation'] as const,
  mailAutomation: (accountId: string, teamId: string | null) => ['accounts', 'mail-automation', teamId, accountId] as const,
  mailSync: (accountId: string) => ['accounts', 'mail-sync', accountId] as const,
  grants: (accountId: string) => ['accounts', 'grants', accountId] as const,
  forAgent: (agentId: string) => ['accounts', 'for-agent', agentId] as const,
  check: (accountId: string, agentId: string, context: string) =>
    ['accounts', 'check', accountId, agentId, context] as const,
}
