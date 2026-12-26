// Voice cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const voiceKeys = {
  all: ['voice'] as const,
  capability: ['voice', 'capability'] as const,
  /** Every list, or one number's: the team-wide key prefixes each number's. */
  telephoneCalls: (generation: string, numberId?: string) =>
    ['voice', 'telephone-calls', generation, ...(numberId ? [numberId] : [])] as const,
  telephoneUsage: (generation: string, month: string) =>
    ['voice', 'telephone-usage', generation, month] as const,
  telephoneCallHistory: (callId: string | null, generation: string) =>
    ['voice', 'telephone-calls', 'history', callId, generation] as const,
}
