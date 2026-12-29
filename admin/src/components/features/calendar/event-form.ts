import {
  NESSIE_EVENT_KINDS, NessieEventWriteSchema, WORKING_DAYS,
  type CalendarRepeat, type ClientTaskReference, type NessieCalendarEvent, type NessieEventDetail, type NessieEventKind,
  type NessieEventPatch, type NessieEventScope, type NessieEventTravel, type NessieEventWrite, type WorkingDay,
} from '@nessie/schemas'

import type { NessieEventWriteInput } from '../../../facades/team-calendar/schedule'
import { addDays, dayKey, dayOfKey } from '../team-calendar/days'
import type { CalendarPlan } from './useCalendarPlan'

/**
 * The event dialog's fields as values, and what saving them sends. Pure: the
 * dialog draws it, and what each kind of event asks for and sends is tested
 * without a browser.
 */

export type TravelForm = {
  on: boolean
  minutes: string
  fromPlaceId: string
  fromLocation: string
  driverUserId: string
  distanceKm: string
}
export type RepeatForm = {
  every: 'never' | CalendarRepeat['every']
  interval: string
  days: WorkingDay[]
  on: string
  off: string
  until: string
}
export type EventForm = {
  kind: NessieEventKind
  /** A calendar's id, or one of the two that are made with their first event. */
  calendarId: string
  title: string
  allDay: boolean
  /** A local date and a local time each, as their fields write them. */
  startDay: string
  startTime: string
  endDay: string
  endTime: string
  everyone: boolean
  attendees: string[]
  away: boolean
  crewId: string
  leadUserId: string
  headcount: string
  breakMinutes: string
  projectId: string
  task: { id: string; title: string } | null
  client: ClientTaskReference | null
  placeId: string
  location: string
  fromPlaceId: string
  fromLocation: string
  distanceKm: string
  bookableIds: string[]
  there: TravelForm
  back: TravelForm
  repeat: RepeatForm
  notes: string
}

const pad = (value: number) => String(value).padStart(2, '0')
export const timeValue = (date: Date): string => `${pad(date.getHours())}:${pad(date.getMinutes())}`
const NO_TRAVEL: TravelForm = { on: false, minutes: '30', fromPlaceId: '', fromLocation: '', driverUserId: '', distanceKm: '' }
export const weekdayOf = (day: Date): WorkingDay => WORKING_DAYS[(day.getDay() + 6) % 7]!

/** What a new event starts as: its time, and whatever the place it was asked for from already knows. */
export type EventStart = Partial<Omit<EventForm, 'startDay' | 'startTime' | 'endDay' | 'endTime'>> & {
  kind: NessieEventKind; calendarId: string; start: Date; end: Date
}

const times = (start: Date, end: Date, allDay: boolean) => {
  // An all-day event ends at the midnight after its last day, and its field names that last day.
  const last = allDay ? addDays(end, -1) : end
  return {
    startDay: dayKey(start), startTime: timeValue(start),
    endDay: dayKey(last < start ? start : last), endTime: timeValue(end),
  }
}

export const newForm = ({ start, end, ...known }: EventStart): EventForm => ({
  title: '', allDay: false, everyone: false, attendees: [], away: false, crewId: '', leadUserId: '', headcount: '',
  breakMinutes: '', projectId: '', task: null, client: null, placeId: '', location: '', fromPlaceId: '', fromLocation: '',
  distanceKm: '', bookableIds: [], there: NO_TRAVEL, back: NO_TRAVEL,
  repeat: { every: 'never', interval: '1', days: [weekdayOf(start)], on: '4', off: '4', until: dayKey(addDays(start, 28)) },
  notes: '', ...known, ...times(start, end, known.allDay ?? false),
})

const atHour = (day: Date, hour: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour)
export const shiftSpan = (day: Date) => ({ start: atHour(day, 8), end: atHour(day, 16) })
// Count from the resolved local start in case the clocks skip the requested hour.
const hourFrom = (start: Date) => ({ start, end: atHour(start, start.getHours() + 1) })

/** Outside the calendar, start a shift tomorrow or another event at the next full hour. */
export const nextSpan = (kind: NessieEventKind, now: Date) =>
  kind === 'shift' ? shiftSpan(addDays(now, 1)) : hourFrom(atHour(now, now.getHours() + 1))

/** Match CalendarPlanDays.newDay on iOS and Android, including weeks and lists away from today. */
export const newPlanSpan = (kind: 'event' | 'shift', plan: Pick<CalendarPlan, 'view' | 'day' | 'days'>, now: Date) => {
  const today = dayKey(now)
  const day = plan.view === 'day' || plan.view === 'month' ? plan.day
    : plan.days.find(date => dayKey(date) === today) ?? plan.days[0] ?? plan.day
  if (kind === 'shift') return shiftSpan(day)
  return dayKey(day) === today ? nextSpan(kind, now) : hourFrom(atHour(day, 9))
}

const text = (value: number | null | undefined): string => (value === null || value === undefined ? '' : String(value))

const travelForm = (journey: NessieCalendarEvent | undefined, leg: 'there' | 'back'): TravelForm => {
  if (!journey) return NO_TRAVEL
  const far = leg === 'there' ? { place: journey.fromPlace, words: journey.fromLocation }
    : { place: journey.place, words: journey.location }
  return {
    on: true, minutes: String(Math.round((Date.parse(journey.end) - Date.parse(journey.start)) / 60_000)),
    fromPlaceId: far.place?.id ?? '', fromLocation: far.words ?? '', driverUserId: journey.leadUserId ?? '',
    distanceKm: text(journey.distanceKm),
  }
}

/** The form of an event that is there, with the journeys beside it. */
export const formOf = ({ event, journeys }: Pick<NessieEventDetail, 'event' | 'journeys'>): EventForm => {
  const start = new Date(event.start)
  const base = newForm({
    kind: event.kind, calendarId: event.calendarId, start, end: new Date(event.end), allDay: event.allDay,
  })
  const { repeat } = event
  return {
    ...base, title: event.title, everyone: event.everyone, attendees: [...event.attendees], away: event.away,
    crewId: event.crew?.id ?? '', leadUserId: event.leadUserId ?? '', headcount: text(event.headcount),
    breakMinutes: text(event.breakMinutes), projectId: event.project?.id ?? '',
    task: event.task ? { id: event.task.id, title: event.task.title } : null, client: event.client ?? null,
    placeId: event.place?.id ?? '', location: event.location ?? '', fromPlaceId: event.fromPlace?.id ?? '',
    fromLocation: event.fromLocation ?? '', distanceKm: text(event.distanceKm),
    bookableIds: event.bookables?.map((bookable) => bookable.id) ?? [],
    there: travelForm(journeys.find((journey) => journey.leg === 'there'), 'there'),
    back: travelForm(journeys.find((journey) => journey.leg === 'back'), 'back'),
    repeat: repeat ? {
      ...base.repeat, every: repeat.every, until: repeat.until,
      ...('interval' in repeat ? { interval: String(repeat.interval) } : {}),
      ...(repeat.every === 'week' ? { days: [...repeat.days] } : {}),
      ...(repeat.every === 'rota' ? { on: String(repeat.on), off: String(repeat.off) } : {}),
    } : base.repeat,
    notes: event.notes ?? '',
  }
}

export type EventFields = {
  people: boolean; crew: boolean; lead: 'leads' | 'drives' | null; headcount: boolean; away: boolean
  links: boolean; from: boolean; bookables: boolean; travel: boolean; repeat: boolean
  start: boolean; end: boolean
}
/**
 * What the dialog asks for. A person's own calendar is their own time, so it
 * names nobody; travel to a shift is the shift's to say, and a journey of its
 * own says where it starts.
 */
export const fieldsOf = (form: Pick<EventForm, 'kind'>, personal: boolean, leg?: NessieCalendarEvent['leg']): EventFields => {
  const ofShift = leg !== undefined
  return {
    // The shift fixes the arrival on the way there and the departure on the way back.
    start: leg !== 'back', end: leg !== 'there',
    people: !personal && !ofShift, crew: !personal && !ofShift && form.kind !== 'block',
    lead: personal ? null : form.kind === 'journey' ? 'drives' : form.kind === 'shift' && !ofShift ? 'leads' : null,
    headcount: form.kind === 'shift', away: form.kind === 'event', links: !ofShift, from: form.kind === 'journey',
    bookables: !ofShift && form.kind !== 'block', travel: form.kind === 'shift', repeat: !ofShift,
  }
}
/** The kinds a calendar can hold: a shift is work somebody is put on, so a person's own calendar has none. */
export const kindsFor = (personal: boolean): NessieEventKind[] =>
  personal ? ['block', 'event', 'journey'] : NESSIE_EVENT_KINDS.filter((kind) => kind !== 'block')

/** Start and end as instants; null while a field does not name a time. */
export const spanOf = (form: EventForm): { start: Date; end: Date } | null => {
  const first = dayOfKey(form.startDay)
  const last = dayOfKey(form.endDay)
  if (!first || !last) return null
  if (form.allDay) return { start: first, end: addDays(last, 1) }
  const at = (day: Date, time: string): Date | null => {
    const match = /^(\d{2}):(\d{2})/u.exec(time)
    return match ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(match[1]), Number(match[2])) : null
  }
  const start = at(first, form.startTime)
  const end = at(last, form.endTime)
  return start && end ? { start, end } : null
}

/** A new start keeps the length: the end moves with it, over midnight when the shift runs through the night. */
export const withStart = (form: EventForm, change: Partial<Pick<EventForm, 'startDay' | 'startTime'>>): EventForm => {
  const before = spanOf(form)
  const next = { ...form, ...change }
  const start = spanOf({ ...next, endDay: '2999-12-31' })?.start
  if (!before || !start || before.end <= before.start) return next
  // A weekly repeat on the day it started on follows that day.
  const { days } = form.repeat
  const follows = days.length === 1 && days[0] === weekdayOf(before.start)
  const repeat = follows ? { ...form.repeat, days: [weekdayOf(start)] } : form.repeat
  const end = new Date(start.getTime() + before.end.getTime() - before.start.getTime())
  return { ...next, repeat, ...times(start, end, form.allDay) }
}

const number = (value: string): number | null => {
  const parsed = Number(value.replace(',', '.'))
  return value.trim() && Number.isFinite(parsed) ? parsed : null
}
const whole = (value: string): number | null => {
  const parsed = number(value)
  return parsed === null ? null : Math.round(parsed)
}

const travelOf = (form: TravelForm): NessieEventTravel | null => (form.on ? {
  minutes: whole(form.minutes) ?? 0, fromPlaceId: form.fromPlaceId || null,
  fromLocation: form.fromPlaceId ? null : form.fromLocation.trim() || null,
  driverUserId: form.driverUserId || null, distanceKm: number(form.distanceKm),
} : null)

export const repeatOfForm = (form: RepeatForm): CalendarRepeat | null => {
  const interval = whole(form.interval) ?? 1
  switch (form.every) {
    case 'never': return null
    case 'week': return { every: 'week', interval, days: form.days, until: form.until }
    case 'rota': return { every: 'rota', on: whole(form.on) ?? 0, off: whole(form.off) ?? 0, until: form.until }
    default: return { every: form.every, interval, until: form.until }
  }
}

export type FormProblem = 'title' | 'time' | 'repeat' | 'travel' | 'other'

/** Everything the form says, as a new event. */
export const writeOf = (
  form: EventForm, { personal, draft }: { personal: boolean; draft: boolean },
): { event: NessieEventWrite } | { problem: FormProblem } => {
  const span = spanOf(form)
  if (!form.title.trim()) return { problem: 'title' }
  if (!span || span.end <= span.start) return { problem: 'time' }
  const fields = fieldsOf(form, personal)
  const parsed = NessieEventWriteSchema.safeParse({
    kind: form.kind, title: form.title,
    start: span.start.toISOString(), end: span.end.toISOString(), allDay: form.allDay,
    ...(draft && !personal ? { draft: true } : {}),
    location: form.placeId ? '' : form.location, placeId: form.placeId || null, notes: form.notes,
    away: fields.away && form.away, everyone: fields.people && form.everyone,
    attendees: fields.people && !form.everyone ? form.attendees : [],
    crewId: fields.crew ? form.crewId || null : null, leadUserId: fields.lead ? form.leadUserId || null : null,
    headcount: fields.headcount ? whole(form.headcount) : null,
    breakMinutes: fields.headcount ? whole(form.breakMinutes) : null,
    projectId: form.projectId || null, taskId: form.task?.id ?? null, client: form.client,
    fromPlaceId: fields.from ? form.fromPlaceId || null : null,
    fromLocation: fields.from && !form.fromPlaceId ? form.fromLocation || null : null,
    distanceKm: fields.from ? number(form.distanceKm) : null,
    bookableIds: fields.bookables ? form.bookableIds : [],
    ...(fields.travel ? { travel: { there: travelOf(form.there), back: travelOf(form.back) } } : {}),
    repeat: repeatOfForm(form.repeat),
  } satisfies NessieEventWriteInput)
  if (parsed.success) return { event: parsed.data }
  const at = parsed.error.issues[0]?.path[0]
  return { problem: at === 'title' ? 'title' : at === 'start' || at === 'end' ? 'time'
    : at === 'repeat' ? 'repeat' : at === 'travel' ? 'travel' : 'other' }
}

const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)

/** Only what differs from the event as it was opened, so two people changing different things both keep theirs. */
export const patchOf = (
  before: EventForm, form: EventForm, { personal, scope, publish = false }: {
    personal: boolean; scope: NessieEventScope; publish?: boolean
  },
): { patch: Partial<NessieEventPatch> } | { problem: FormProblem } => {
  const next = writeOf(form, { personal, draft: false })
  if ('problem' in next) return next
  const old = writeOf(before, { personal, draft: false })
  const previous: Partial<NessieEventWrite> = 'event' in old ? old.event : {}
  const names = Object.keys(next.event) as (keyof NessieEventWrite)[]
  const changes = Object.fromEntries(names.filter((name) => !same(next.event[name], previous[name]))
    .map((name) => [name, next.event[name]])) as Partial<NessieEventPatch>
  // A start and an end go together: one of them alone would move or stretch the event.
  if (changes.start !== undefined || changes.end !== undefined) {
    changes.start = next.event.start
    changes.end = next.event.end
  }
  return { patch: {
    ...changes, ...(form.calendarId !== before.calendarId ? { calendarId: form.calendarId } : {}),
    ...(publish ? { draft: false } : {}), scope,
  } }
}
export const nothingChanged = (patch: Partial<NessieEventPatch>): boolean =>
  Object.keys(patch).every((name) => name === 'scope')
