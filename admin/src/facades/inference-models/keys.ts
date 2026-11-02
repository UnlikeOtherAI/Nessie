// Deployment model-catalogue cache keys. The rules every keys.ts answers to — a
// family root that prefixes its members, and no key spelled as a literal at a
// call site — are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const inferenceModelKeys = {
  all: ['inference-models'] as const,
  // The paged Ledger catalogue with this organisation's decisions folded in.
  // `usePagedList` appends the page identity through `paginationKeys.page`, so
  // a toggle invalidating the root reaches every page of it.
  catalog: ['inference-models', 'catalog'] as const,
  customerPrices: (pairs: string) => ['inference-models', 'customer-prices', pairs] as const,
  teamCatalog: (teamId: string) => ['inference-models', 'team-catalog', teamId] as const,
  // The agents still running on one pair, behind a row's "Still used by".
  pinnedAgents: (provider: string, model: string, teamId: string | null) =>
    ['inference-models', 'pinned-agents', provider, model, teamId] as const,
  // Simple model choices. One prefix holds every scope's settings and every
  // effective read, because a write at the organisation changes what each team
  // inherits and what each picker offers. Under the family root on purpose: an
  // availability decision changes the models a level may be mapped to.
  modelTiers: ['inference-models', 'model-tiers'] as const,
  // The levels a picker offers — the session team's, or an agent's own team's.
  effectiveModelTiers: (agentId?: string) =>
    ['inference-models', 'model-tiers', 'effective', agentId ?? 'session'] as const,
  // A team id means something only at team scope, so the organisation's key
  // is one key whichever team the caller happened to hold.
  modelTierSettings: (scope: 'organization' | 'team', teamId?: string) =>
    ['inference-models', 'model-tiers', 'settings', scope, scope === 'team' ? teamId ?? null : null] as const,
  // The installation's default levels, which every organisation's ladder and
  // every estimate resolves from — so it sits under the same prefix.
  installationModelTiers: ['inference-models', 'model-tiers', 'installation'] as const,
}
