// Standing machine access cache keys (the rules are in src/lib/query-keys.ts).

export const standingPolicyKeys = {
  all: ['standing-policies'] as const,
  executor: (executorId?: string) => ['standing-policies', 'executor', executorId] as const,
}
