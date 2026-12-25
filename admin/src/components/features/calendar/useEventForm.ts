import { useMemo, useState } from 'react'
import {
  markRepeatedChecks, scheduleChecks, type CalendarSchedule, type NessieCalendarEvent, type NessieEventDetail,
  type NessieEventKind, type NessieEventScope, type ScheduleCheck,
} from '@nessie/schemas'

import { useTeamCalendarWeek } from '../../../facades/team-calendar/hooks'
import {
  useCalendarResource, useCalendarSchedule, useChangeCalendarEvent, useCreateCalendarEvent, usePlanningSetup,
} from '../../../facades/team-calendar/schedule'
import { addDays, startOfDay } from '../team-calendar/days'
import {
  formOf, kindsFor, newForm, nothingChanged, patchOf, spanOf, writeOf,
  type EventForm, type EventStart, type FormProblem,
} from './event-form'
import { checksWithBusy, scheduledEvents } from './shift-rows'

/** The event the form describes, as the plan's checks read one: enough of it to be checked, and nothing more. */
const CANDIDATE = 'candidate'
const candidateOf = (form: EventForm, id: string, schedule: CalendarSchedule): NessieCalendarEvent | null => {
  const span = spanOf(form)
  if (!span || span.end <= span.start) return null
  const place = schedule.places.find((entry) => entry.id === form.placeId)
  const headcount = Number(form.headcount)
  return {
    id, calendarId: form.calendarId, kind: form.kind, title: form.title,
    start: span.start.toISOString(), end: span.end.toISOString(),
    allDay: form.allDay, away: form.away, everyone: form.everyone, attendees: form.everyone ? [] : form.attendees,
    ...(headcount > 0 ? { headcount } : {}),
    ...(place ? { place: { id: place.id, name: place.name, address: place.address } } : {}),
    bookables: schedule.bookables.filter((entry) => form.bookableIds.includes(entry.id))
      .map(({ id: key, name, kind }) => ({ id: key, name, kind })),
  }
}

/** A place written by hand that the team will want again is kept, so the next shift there is chosen, not typed. */
const keepsPlace = (form: EventForm): boolean => !form.placeId && Boolean(form.location.trim())

/** The event dialog's state: the form, the team's plan around it, what is worth a look, and saving. */
export const useEventForm = ({ teamId, start, detail }: {
  teamId: string | null
  /** A new event. */
  start?: EventStart | undefined
  /** The event being changed. */
  detail?: NessieEventDetail | undefined
}) => {
  const [before] = useState<EventForm>(() => (detail ? formOf(detail) : newForm(start!)))
  const [form, setForm] = useState<EventForm>(before)
  const [scope, setScope] = useState<NessieEventScope>('one')
  const [keepPlace, setKeepPlace] = useState(false)
  const [problem, setProblem] = useState<FormProblem | 'failed' | null>(null)
  const create = useCreateCalendarEvent()
  const change = useChangeCalendarEvent()
  const places = useCalendarResource('places')

  // The plan of the days around it, for its clashes: the night before counts too, for enough rest.
  const span = spanOf(form)
  const first = startOfDay(span?.start ?? new Date()).getTime()
  const range = useMemo(() => ({
    from: addDays(new Date(first), -1).toISOString(), to: addDays(new Date(first), 3).toISOString(),
  }), [first])
  const around = useCalendarSchedule(teamId, range.from, range.to).data
  // Who, which crews and which vehicles there are does not depend on the day, so none of it waits for that day.
  const setup = usePlanningSetup(teamId).data
  const data = around ?? setup
  const own = data?.calendars.find((calendar) => calendar.mine)
  const changeable = useMemo(() => data?.calendars.filter((calendar) => calendar.canChange) ?? [], [data])
  const personal = form.calendarId === 'mine' || (own !== undefined && own.id === form.calendarId)
  const people = personal ? [] : form.attendees
  const week = useTeamCalendarWeek(people.length > 0 ? teamId : null, range.from, range.to, people)

  const id = detail?.event.id ?? CANDIDATE
  const checks = useMemo((): ScheduleCheck[] => {
    const candidate = around && !personal ? candidateOf(form, id, around) : null
    if (!around || !candidate || !(form.kind === 'shift' || form.kind === 'journey')) return []
    // The shift's own journeys move with it, so they are not something it clashes with.
    const others = scheduledEvents(around).filter((event) => event.id !== id && event.shiftId !== id)
    const events = [...others, candidate]
    const plan = { ...around, mine: [], calendars: [{ ...around.calendars[0]!, events }] }
    const found = scheduleChecks({ events, people: around.people, bookables: around.bookables, travel: around.travel })
    const busy = around.calendars.length > 0 ? checksWithBusy({ ...plan, checks: [] }, week.data?.people) : []
    // Who is still missing is on the form already, and a journey is offered under Travel.
    const about = [...found, ...busy].filter((check) =>
      check.eventId === id && check.kind !== 'short' && check.kind !== 'no_journey')
    return markRepeatedChecks(about, events).filter((check) => !check.repeats)
  }, [around, form, id, personal, week.data])

  const set = (next: Partial<EventForm>) => { setProblem(null); setForm((current) => ({ ...current, ...next })) }
  /**
   * Another kind goes where that kind is kept: a shift with the team's
   * shifts, time for oneself on one's own calendar.
   */
  const setKind = (kind: NessieEventKind) => {
    const shared = data?.scheduleCalendarId ?? 'schedule'
    const calendarId = kind === 'block' ? own?.id ?? 'mine'
      : personal && !kindsFor(true).includes(kind) ? shared
        : kind === 'event' || !personal ? form.calendarId : own?.id ?? 'mine'
    set({ kind, calendarId })
  }
  const setCalendar = (calendarId: string) => {
    const mine = calendarId === 'mine' || calendarId === own?.id
    set({ calendarId, ...(kindsFor(mine).includes(form.kind) ? {} : { kind: 'event' }) })
  }
  /** A crew brings its people, who leads them, and what they take. The crew before it takes its own away. */
  const setCrew = (crewId: string) => {
    const crew = data?.crews.find((entry) => entry.id === crewId)
    const previous = data?.crews.find((entry) => entry.id === form.crewId)
    const peopleOf = (entry: typeof crew) => [...entry?.members ?? [], ...(entry?.leadUserId ? [entry.leadUserId] : [])]
    const kept = form.attendees.filter((userId) => !peopleOf(previous).includes(userId))
    const taken = form.bookableIds.filter((key) => !previous?.bookableIds.includes(key))
    if (!crew) {
      const leadUserId = kept.includes(form.leadUserId) ? form.leadUserId : ''
      set({ crewId: '', attendees: kept, bookableIds: taken, leadUserId })
      return
    }
    set({
      crewId, everyone: false, leadUserId: crew.leadUserId ?? '',
      attendees: [...new Set([...peopleOf(crew), ...kept])],
      bookableIds: [...new Set([...taken, ...crew.bookableIds])],
    })
  }

  const pending = create.isPending || change.isPending || places.create.isPending
  /** Save it; the id of the event when it was, null when something has to be put right first. */
  const save = async (as: 'draft' | 'published'): Promise<string | null> => {
    const checked = detail ? patchOf(before, form, { personal, scope, publish: as === 'published' && detail.event.draft === true })
      : writeOf(form, { personal, draft: as === 'draft' })
    if ('problem' in checked) { setProblem(checked.problem); return null }
    try {
      let placeId = ''
      if (keepPlace && keepsPlace(form)) {
        placeId = (await places.create.mutateAsync({ name: form.location.trim().slice(0, 120) })).id
      }
      const at = placeId ? { placeId, location: '' } : {}
      if ('event' in checked) {
        return (await create.mutateAsync({ calendarId: form.calendarId, event: { ...checked.event, ...at } })).id
      }
      if (!detail) return null
      if (!nothingChanged({ ...checked.patch, ...at })) {
        await change.mutateAsync({ eventId: detail.event.id, patch: { ...checked.patch, ...at } })
      }
      return detail.event.id
    } catch {
      setProblem('failed')
      return null
    }
  }

  return {
    form, set, setKind, setCalendar, setCrew, scope, setScope, keepPlace, setKeepPlace,
    problem, pending, save, checks, personal,
    schedule: data, changeable, own, canKeepPlace: keepsPlace(form) && (data?.canPlan ?? false),
    dirty: detail ? JSON.stringify(form) !== JSON.stringify(before) : true,
  }
}
export type EventFormState = ReturnType<typeof useEventForm>
