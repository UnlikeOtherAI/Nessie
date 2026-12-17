// Trigger cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const triggerKeys = {
  all: ['triggers'] as const,
  /** One trigger by id: its own page, for a viewer who cannot read the whole list. */
  detail: (triggerId: string | undefined) => ['triggers', 'detail', triggerId] as const,
  personalAuthorization: (triggerId: string) => ['triggers', 'personal-authorization', triggerId] as const,
  weeklyTasks: (agentId: string, generation: string) => ['triggers', 'weekly-tasks', agentId, generation] as const,
  weeklyProjection: (triggerId: string, generation: string) =>
    ['triggers', triggerId, 'weekly-projection', generation] as const,
  // An absent id keeps its slot rather than collapsing to a placeholder, so a
  // disabled render and an enabled one agree on cache identity.
  evidence: (triggerId: string, deliveryId: string) => ['triggers', triggerId, 'evidence', deliveryId] as const,
  history: (triggerId: string | undefined, limit: number) =>
    ['triggers', triggerId, 'history', limit] as const,
  emailReplyConsent: (triggerId: string) => ['triggers', triggerId, 'email-replies'] as const,
  /**
   * An agent's done one-off schedules, a page at a time. Under the family root,
   * so every trigger mutation's `triggerKeys.all` invalidation re-reads it: a
   * done one-off given a new time leaves this list in the same refresh that
   * adds it to the live one.
   */
  agentDone: (agentId: string | undefined) => ['triggers', 'agent-done', agentId] as const,
}
