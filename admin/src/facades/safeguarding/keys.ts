// Safeguarding review cache keys (docs/standards/safeguarding-review.md). The
// cases are the platform's, not a team's, so no key names a team; the rules
// every keys.ts answers to are in src/lib/query-keys.ts.

export const safeguardingKeys = {
  all: ['safeguarding'] as const,
  list: (status: 'open' | 'decided') => ['safeguarding', 'cases', status] as const,
  case: (caseId: string) => ['safeguarding', 'case', caseId] as const,
  conversation: (caseId: string) => ['safeguarding', 'case', caseId, 'conversation'] as const,
}
