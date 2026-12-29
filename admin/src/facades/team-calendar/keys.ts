import type { CalendarLinkedQuery } from '@nessie/schemas'

// Team calendar cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const teamCalendarKeys = {
  all: ['team-calendar'] as const,
  /** The reader's Calendars list in the selected team: their accounts and the calendars kept in Nessie. */
  directory: (teamId: string | null) => ['team-calendar', 'directory', teamId ?? 'none'] as const,
  meetingAccess: (teamId: string | null) => ['team-calendar', 'meeting-access', teamId ?? 'none'] as const,
  /** One range of the selected team's week, for everyone or the people named; the team is the session's. */
  week: (teamId: string | null, from: string, to: string, people: readonly string[] | null = null) =>
    ['team-calendar', 'week', teamId ?? 'none', from, to, people ? [...people].sort().join(',') : 'everyone'] as const,
  /** One range of the team's planned work, with its crews, places, vehicles and equipment. */
  schedule: (teamId: string | null, from: string, to: string) =>
    ['team-calendar', 'schedule', teamId ?? 'none', from, to] as const,
  /** One event with everything it is linked to. */
  event: (teamId: string | null, eventId: string) => ['team-calendar', 'event', teamId ?? 'none', eventId] as const,
  /** What one linked thing has planned, page by page. */
  linked: (teamId: string | null, thing: Partial<CalendarLinkedQuery>) =>
    ['team-calendar', 'linked', teamId ?? 'none', new URLSearchParams(
      Object.entries(thing).map(([name, value]) => [name, String(value)])).toString()] as const,
}
