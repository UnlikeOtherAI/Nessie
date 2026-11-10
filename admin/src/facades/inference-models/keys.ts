// Deployment model-catalogue cache keys. The rules every keys.ts answers to — a
// family root that prefixes its members, and no key spelled as a literal at a
// call site — are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const inferenceModelKeys = {
  all: ['inference-models'] as const,
  customerPrices: (pairs: string) => ['inference-models', 'customer-prices', pairs] as const,
  // Tiers and residency. One prefix holds the installation's plan, every
  // scope's residency and every picker's offer: a change to the plan changes
  // what each residency offers, and a change of residency changes what each
  // picker in that scope offers.
  tiers: ['inference-models', 'tiers'] as const,
  // The tiers a picker offers — the session team's, or an agent's own team's.
  tierOffers: (agentId?: string) => ['inference-models', 'tiers', 'offers', agentId ?? 'session'] as const,
  // The installation's plan: each residency's tiers, for the instance operator.
  tierPlan: ['inference-models', 'tiers', 'plan'] as const,
  // A team id means something only at team scope, so the organisation's key
  // is one key whichever team the caller happened to hold.
  residency: (scope: 'organization' | 'team', teamId?: string) =>
    ['inference-models', 'tiers', 'residency', scope, scope === 'team' ? teamId ?? null : null] as const,
}
