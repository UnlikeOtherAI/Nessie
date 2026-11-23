// Team calendar cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const teamCalendarKeys = {
  all: ['team-calendar'] as const,
  /** The reader's Calendars list in the selected team: their accounts and the calendars kept in Nessie. */
  directory: (teamId: string | null) => ['team-calendar', 'directory', teamId ?? 'none'] as const,
  /** One range of the selected team's week, for everyone or the people named; the team is the session's. */
  week: (teamId: string | null, from: string, to: string, people: readonly string[] | null = null) =>
    ['team-calendar', 'week', teamId ?? 'none', from, to, people ? [...people].sort().join(',') : 'everyone'] as const,
}
