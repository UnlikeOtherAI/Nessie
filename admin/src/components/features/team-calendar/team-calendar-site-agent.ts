import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import type { CommonFreeTime, NessieCalendar, TeamCalendarPerson, TeamCalendarRosterPerson } from '@nessie/schemas'

import { CALENDAR_VIEWS, MEETING_LENGTHS, type CalendarView, type MeetingLength } from './calendar-address'
import { dayOfKey } from './days'

/**
 * The Calendar page's own page tools (WebMCP, docs/testing/site-agent-capabilities.md):
 * what the grid draws, read as values, and the two things its controls do that
 * a generic click cannot name: choose what is on screen, and open the meeting
 * dialog on a free time. They hold nothing the page does not already show the
 * reader, and they send nothing: a meeting is still created by the dialog's
 * own button.
 *
 * References are leases minted by an inspection, never user ids or times a
 * caller could guess, and they end when the page shows something else.
 */

export type TeamCalendarSnapshot = {
  view: CalendarView
  /** The local days on screen, as the instants the read covers. */
  from: Date
  to: Date
  meetingMinutes: number
  /** No people filter: the whole team is shown. */
  everyone: boolean
  roster: readonly TeamCalendarRosterPerson[]
  /** The rows on screen, each as far as its person shows the team. */
  people: readonly TeamCalendarPerson[]
  free: Pick<CommonFreeTime, 'slots' | 'checked' | 'unknown'>
  nameOf: (person: { displayName: string | null; self: boolean }) => string
  /** The calendars kept in Nessie the reader may read, with their events on screen. */
  calendars: readonly NessieCalendar[]
  /** The one calendar the page is narrowed to; null while it shows them all. */
  calendarId: string | null
}

export type TeamCalendarPageTools = {
  /** What the page shows now; null while it shows nothing a tool may read. */
  snapshot: () => TeamCalendarSnapshot | null
  show: (change: {
    view?: CalendarView; day?: Date; people?: readonly string[] | null; length?: MeetingLength
    calendar?: string | null
  }) => void
  /** Open the meeting dialog on a free time, as pressing its green block does. */
  openFreeTime: (slot: { start: Date; end: Date }) => void
}

const MAX_EVENTS = 60
const reference = { type: 'string', minLength: 1, maxLength: 80 }
const schema = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type: 'object', properties, additionalProperties: false, ...extra,
})
const failed = (error: string) => ({ status: 'failed', error })

type Lease =
  | { kind: 'person'; userId: string }
  | { kind: 'free'; start: Date; end: Date }
  | { kind: 'calendar'; calendarId: string }

const eventOf = (event: TeamCalendarPerson['events'][number]) => ({
  start: event.start, end: event.end, allDay: event.allDay,
  kind: event.away ? 'away' : event.free ? 'free' : 'busy',
  ...(event.title !== undefined ? { title: event.title } : {}),
  // Which way a shift's journey goes: it is named after its shift.
  ...(event.leg ? { journey: event.leg } : {}),
  ...(event.location ? { location: event.location } : {}),
  ...(event.guests ? { guests: event.guests } : {}),
  ...(event.moreGuests ? { moreGuests: event.moreGuests } : {}),
  // The same value on every person's event of one meeting.
  ...(event.meeting ? { meeting: event.meeting } : {}),
})

export const createTeamCalendarCapabilities = (page: TeamCalendarPageTools): SiteAgentCapabilityDefinition[] => {
  const leases = new Map<string, Lease>()
  let leasedFrom: TeamCalendarSnapshot | null = null
  const lease = (target: Lease): string => {
    const ref = crypto.randomUUID()
    leases.set(ref, target)
    return ref
  }
  /** A reference holds only while the page still shows what was inspected. */
  const resolve = (ref: unknown): Lease | null => {
    if (typeof ref !== 'string' || page.snapshot() !== leasedFrom) return null
    return leases.get(ref) ?? null
  }
  const release = () => { leases.clear(); leasedFrom = null }
  const annotations = (readOnlyHint: boolean) => ({
    readOnlyHint, consequentialHint: false, untrustedContentHint: true,
  })

  return [{
    name: 'calendar_inspect',
    description: 'Read the Calendar as it is on screen: the day, week or month shown, each person’s row (busy, away and '
      + 'free time as far as that person shows the team, their working hours and time off), the calendars kept in '
      + 'Nessie with their events, and the times in "Free for all". A row whose `calendar` is not `connected` is unknown, never free. Events with the same '
      + '`meeting` are one meeting on several rows. References are temporary; inspect again after any change.',
    inputSchema: schema({}), annotations: annotations(true),
    execute: () => {
      const shown = page.snapshot()
      if (!shown) return failed('current_calendar_required')
      release()
      leasedFrom = shown
      const refs = new Map(shown.roster.map((person) => [person.userId, lease({ kind: 'person', userId: person.userId })]))
      const onScreen = new Set(shown.people.map((person) => person.userId))
      return {
        status: 'observed', view: shown.view, from: shown.from.toISOString(), to: shown.to.toISOString(),
        meetingMinutes: shown.meetingMinutes, showing: shown.everyone ? 'everyone' : 'chosen_people',
        team: shown.roster.map((person) => ({
          ref: refs.get(person.userId), name: shown.nameOf(person), you: person.self,
          onScreen: onScreen.has(person.userId),
        })),
        people: shown.people.map((person) => ({
          ref: refs.get(person.userId), name: shown.nameOf(person), you: person.self,
          calendar: person.calendar, shows: person.sharing, workingHours: person.workingHours,
          timeOff: person.timeOff.map((entry) => ({ start: entry.start, end: entry.end })),
          events: person.events.slice(0, MAX_EVENTS).map(eventOf),
          ...(person.events.length > MAX_EVENTS ? { moreEvents: person.events.length - MAX_EVENTS } : {}),
        })),
        // Calendars kept in Nessie: the team's, a project's, the reader's own. Each event names who it takes time from.
        calendars: shown.calendars.map((calendar) => ({
          ref: lease({ kind: 'calendar', calendarId: calendar.id }),
          kind: calendar.kind, ...(calendar.name ? { name: calendar.name } : {}), canChange: calendar.canChange,
          // The team's one calendar for shifts: the Shifts tab plans on it.
          ...(calendar.schedule ? { shifts: true } : {}),
          // The page is narrowed to this calendar: its row in the menu was pressed, or calendar_show named it.
          ...(calendar.id === shown.calendarId ? { shownAlone: true } : {}),
          events: calendar.events.slice(0, MAX_EVENTS).map((event) => ({
            title: event.title, ...(event.leg ? { journey: event.leg } : {}),
            start: event.start, end: event.end, allDay: event.allDay,
            ...(event.location ? { location: event.location } : {}), away: event.away,
            people: event.everyone ? 'everyone' : shown.roster
              .filter((person) => event.attendees.includes(person.userId)).map((person) => shown.nameOf(person)),
          })),
        })),
        freeForAll: {
          times: shown.free.slots.map((slot) => ({
            ref: lease({ kind: 'free', start: slot.start, end: slot.end }),
            start: slot.start.toISOString(), end: slot.end.toISOString(),
          })),
          // Counted: their calendars can be checked. Everybody else is unknown, and never free.
          counted: shown.free.checked.length, notCounted: shown.free.unknown.length,
        },
      }
    },
  }, {
    name: 'calendar_show',
    description: 'Choose what the Calendar shows, as its own controls do: the day, week or month view, the day, the people '
      + '(references from calendar_inspect; an empty list shows everyone), one calendar kept in Nessie to narrow the '
      + 'page to (its reference; null shows every calendar again) and the meeting length "Free for all" looks for. '
      + 'Nothing is saved or sent. Inspect again afterwards.',
    inputSchema: schema({
      view: { type: 'string', enum: [...CALENDAR_VIEWS] },
      day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'A local date, YYYY-MM-DD.' },
      people: { type: 'array', items: reference, maxItems: 100 },
      meetingMinutes: { type: 'integer', enum: MEETING_LENGTHS.map(Number) },
      calendar: { type: ['string', 'null'], minLength: 1, maxLength: 80 },
    }, { minProperties: 1 }),
    annotations: annotations(false),
    execute: (args) => {
      if (!page.snapshot()) return failed('current_calendar_required')
      const change: Parameters<TeamCalendarPageTools['show']>[0] = {}
      if (args.view !== undefined) {
        const view = CALENDAR_VIEWS.find((candidate) => candidate === args.view)
        if (!view) return failed('calendar_view_unknown')
        change.view = view
      }
      if (args.day !== undefined) {
        const day = typeof args.day === 'string' ? dayOfKey(args.day) : null
        if (!day) return failed('calendar_day_invalid')
        change.day = day
      }
      if (args.people !== undefined) {
        if (!Array.isArray(args.people)) return failed('current_calendar_reference_required')
        const people = args.people.map(resolve)
        if (people.some((target) => target?.kind !== 'person')) return failed('current_calendar_reference_required')
        const ids = people.flatMap((target) => (target?.kind === 'person' ? [target.userId] : []))
        change.people = ids.length > 0 ? [...new Set(ids)] : null
      }
      if (args.meetingMinutes !== undefined) {
        const length = MEETING_LENGTHS.find((candidate) => Number(candidate) === args.meetingMinutes)
        if (!length) return failed('calendar_meeting_length_unknown')
        change.length = length
      }
      if (args.calendar !== undefined) {
        const target = args.calendar === null ? null : resolve(args.calendar)
        if (args.calendar !== null && target?.kind !== 'calendar') return failed('current_calendar_reference_required')
        change.calendar = target?.kind === 'calendar' ? target.calendarId : null
      }
      if (Object.keys(change).length === 0) return failed('calendar_change_required')
      release()
      page.show(change)
      return { status: 'dispatched' }
    },
  }, {
    name: 'calendar_open_free_time',
    description: 'Open the meeting dialog on a time from "Free for all" (a reference from calendar_inspect), as '
      + 'pressing its green block does: the meeting starts when the free time starts and lasts the chosen length, '
      + 'with the people on screen as guests. Nothing is created or sent until the dialog’s own button is pressed.',
    inputSchema: schema({ ref: reference }, { required: ['ref'] }),
    annotations: annotations(false),
    execute: (args) => {
      const target = resolve(args.ref)
      if (target?.kind !== 'free') return failed('current_calendar_reference_required')
      release()
      page.openFreeTime({ start: target.start, end: target.end })
      return { status: 'dispatched' }
    },
  }]
}
