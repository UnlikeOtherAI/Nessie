import { AGENT_HOURS_DAYS, type OwnAgentHours } from '@nessie/schemas'

/**
 * When agents next answer a member who has hours
 * (docs/standards/member-agent-rules.md → "What the member is told"): today,
 * tomorrow or on a later day, at a time of day. Null while they answer, and
 * for a member with no hours. Pure: the words are each interface's own.
 */
export type AgentsBack = { when: 'today' | 'tomorrow' | 'later'; day: string; time: string }

// 1 January 2024 was a Monday: a fixed week to name a weekday from.
const MONDAY = Date.UTC(2024, 0, 1)

export const agentsBack = (own: OwnAgentHours | null | undefined, language: string): AgentsBack | null => {
  if (!own || own.open || !own.reopens) return null
  const { day, dayOffset, start } = own.reopens
  const [hours, minutes] = start.split(':').map(Number)
  const weekday = new Date(MONDAY + AGENT_HOURS_DAYS.indexOf(day) * 86_400_000)
  return {
    day: new Intl.DateTimeFormat(language, { timeZone: 'UTC', weekday: 'long' }).format(weekday),
    time: new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
      .format(new Date(Date.UTC(2024, 0, 1, hours ?? 0, minutes ?? 0))),
    when: dayOffset === 0 ? 'today' : dayOffset === 1 ? 'tomorrow' : 'later',
  }
}
