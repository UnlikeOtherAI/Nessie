import type {
  CalendarLinked, CalendarSchedule, NessieCalendar, NessieCalendarEvent, NessieEventDetail, TeamCalendarWeek,
} from '@nessie/schemas'

import { ownDays } from '../../lib/local-datetime'

/**
 * What the calendars kept in Nessie answer, with whole days as the reader's own
 * (docs/standards/nessie-calendars.md → `allDay`). Done once, where the answers
 * arrive, so no page has to know that another zone's midnight is not its own.
 */
const eventInOwnDays = (event: NessieCalendarEvent): NessieCalendarEvent => (event.allDay ? ownDays(event) : event)
const eventsInOwnDays = (events: readonly NessieCalendarEvent[]) => events.map(eventInOwnDays)
const calendarsInOwnDays = (calendars: readonly NessieCalendar[]) =>
  calendars.map((calendar) => ({ ...calendar, events: eventsInOwnDays(calendar.events) }))

export const weekInOwnDays = (week: TeamCalendarWeek): TeamCalendarWeek =>
  ({ ...week, calendars: calendarsInOwnDays(week.calendars ?? []), mine: eventsInOwnDays(week.mine ?? []) })

export const scheduleInOwnDays = (schedule: CalendarSchedule): CalendarSchedule => ({
  ...schedule, calendars: calendarsInOwnDays(schedule.calendars), mine: eventsInOwnDays(schedule.mine),
  against: eventsInOwnDays(schedule.against),
})

export const detailInOwnDays = (detail: NessieEventDetail): NessieEventDetail =>
  ({ ...detail, event: eventInOwnDays(detail.event), against: eventsInOwnDays(detail.against) })

export const linkedInOwnDays = (linked: CalendarLinked): CalendarLinked =>
  ({ ...linked, events: eventsInOwnDays(linked.events) })
