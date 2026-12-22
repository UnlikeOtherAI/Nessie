// Deployment model-catalogue cache keys. The rules every keys.ts answers to — a
// family root that prefixes its members, and no key spelled as a literal at a
// call site — are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export type ModelViewer = {
  organisation: string | null
  user: string | null
  team: string | null
  roles: readonly string[]
}

export const inferenceModelKeys = {
  all: ['inference-models'] as const,
  customerPrices: (pairs: string) => ['inference-models', 'customer-prices', pairs] as const,
  // Tiers and residency. One prefix holds the installation's plan, every
  // scope's residency and every picker's offer: a change to the plan changes
  // what each residency offers, and a change of residency changes what each
  // picker in that scope offers.
  tiers: ['inference-models', 'tiers'] as const,
  // The tiers a picker offers — the session team's, or an agent's own team's.
  tierOffers: (viewer: ModelViewer, agentId?: string) =>
    ['inference-models', 'tiers', 'offers', viewer, agentId ?? 'session'] as const,
  // The installation's plan: each residency's tiers, for the instance operator.
  tierPlan: ['inference-models', 'tiers', 'plan'] as const,
  // Even a refusal and an organisation read describe the current viewer's authority.
  residency: (viewer: ModelViewer, scope: 'organization' | 'team', teamId?: string) =>
    ['inference-models', 'tiers', 'residency', viewer, scope, scope === 'team' ? teamId ?? null : null] as const,
}
