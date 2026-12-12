// Agent-portrait cache keys. The rules every keys.ts answers to are documented
// in src/lib/query-keys.ts and enforced by test/query-key-invariants.test.ts.

export const agentPortraitKeys = {
  all: ['agent-portraits'] as const,
  redraw: (teamId: string | null) => ['agent-portraits', 'redraw', teamId ?? 'none'] as const,
}
