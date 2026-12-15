import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { findCommonFreeTime, type NessieCalendar, type NessieCalendarEvent } from '@nessie/schemas'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'

import { useOwnAvailability } from '../../../facades/team-calendar/availability-settings'
import { useCalendarDirectory } from '../../../facades/team-calendar/nessie-calendars'
import { useTeamCalendarWeek } from '../../../facades/team-calendar/hooks'
import { useTeamGuestAddresses } from '../../../facades/team-calendar/meetings'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useConsumedIntents } from '../../../navigation/intent'
import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { useTabParam } from '../../../navigation/useTabParam'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { TabBar } from '../../primitives/TabBar'
import { AvailabilityGrid, type AvailabilityFormats, type TeamPerson } from './AvailabilityGrid'
import {
  layoutAvailability, layoutCalendars, layoutFreeSlots, nowPosition, personNow, visibleHoursFor, type PersonNow,
} from './availability'
import { CalendarsSection } from './CalendarsSection'
import { NessieEventDialog, type NessieEventDraft } from './NessieEventDialog'
import {
  CALENDAR_VIEWS, DEFAULT_MEETING_LENGTH, guestAddressesOf, MEETING_LENGTHS, type CalendarView, type MeetingLength,
} from './calendar-address'
import {
  addDays, dayKey, dayOfKey, localDate, personColours, startOfDay, startOfWeek, WORK_ROTATION_COLOURS,
} from './days'
import { OwnCalendarPanel } from './OwnCalendarPanel'
import { PeopleFilter } from './PeopleFilter'
import { ScheduleMeetingDialog } from './ScheduleMeetingDialog'
import type { TeamCalendarSnapshot } from './team-calendar-site-agent'
import { useCalendarAddress } from './useCalendarAddress'
import { useTeamCalendarSiteAgent } from './useTeamCalendarSiteAgent'
import './team-calendar.css'

const LEGEND = ['titled', 'busy', 'free', 'off', 'unknown'] as const
const QUARTER_MS = 15 * 60_000
const MEETING_INTENT = ['schedule', 'guest'] as const

/** The clock, re-read each minute so "now" and each person's status move by themselves. */
const useNow = (): Date => {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

/**
 * The Calendar page: who in the team is free, one row per person with time
 * across, for a day or a week, narrowed to the people the address names, with
 * the stretches everyone is free together and a meeting scheduled from one.
 * It draws the team's week read and nothing else
 * (docs/standards/team-calendar.md), so it shows of each person exactly what
 * they chose to show.
 */
export const TeamCalendarView = () => {
  const { t, i18n } = useTranslation('teamCalendar')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? null
  const phone = useNavigationLayout() === 'single'
  const now = useNow()
  // Today changes with the date, not with the minute, so the address and the read stay put all day.
  const todayKey = dayKey(now)
  const today = useMemo(() => dayOfKey(todayKey) ?? startOfDay(new Date()), [todayKey])
  const address = useCalendarAddress(today)
  const [length, setLength] = useTabParam<MeetingLength>('length', MEETING_LENGTHS, DEFAULT_MEETING_LENGTH)
  const week = useTeamCalendarWeek(teamId, address.from, address.to, address.people)
  const [searchParams, setSearchParams] = useSearchParams()
  const { state } = useLocation()
  const own = useOwnAvailability()

  const roster = useMemo(() => week.data?.roster ?? [], [week.data])
  const people = useMemo(() => {
    const read = week.data?.people ?? []
    // The answer on screen may still be the one before the last change of people:
    // narrowing shows at once, from the rows already read.
    const named = address.people
    return named ? read.filter((person) => named.includes(person.userId)) : read
  }, [address.people, week.data])
  // Colours follow the whole team, so a person keeps theirs whoever is filtered out.
  const colours = useMemo(() => personColours(roster, WORK_ROTATION_COLOURS), [roster])
  const hours = useMemo(() => visibleHoursFor(people, address.days), [address.days, people])
  const rows = useMemo(() => layoutAvailability(people, address.days, hours), [address.days, hours, people])
  const todayShown = address.days.some((day) => dayKey(day) === todayKey)
  const statuses = useMemo(() => {
    if (!todayShown) return null
    const entries = people.flatMap((person): [string, PersonNow][] => {
      const status = personNow(person, now)
      return status ? [[person.userId, status]] : []
    })
    return new Map(entries)
  }, [now, people, todayShown])

  // A guest who is a teammate is named, by the address the directory already shows the reader.
  // Asked only while an event on screen names its guests.
  const namesGuests = people.some((person) => person.events.some((event) => event.guests !== undefined))
  const addresses = useTeamGuestAddresses(teamId, namesGuests)
  const nameOf = useCallback((person: { displayName: string | null; self: boolean }) =>
    (person.self ? t('you') : userDisplayLabel(person.displayName)), [t])
  const team = useMemo(() => roster.map((person): TeamPerson => {
    const address = addresses.get(person.userId)
    const { userId, displayName, self: isReader } = person
    return { userId, displayName, self: isReader, ...(address ? { address } : {}) }
  }), [addresses, roster])

  // When everyone on screen is free together, from the next quarter hour on: a meeting is never in the past.
  const minutes = Number(length)
  const nextQuarter = Math.ceil(now.getTime() / QUARTER_MS) * QUARTER_MS
  const free = useMemo(() => {
    const rangeEnd = addDays(address.days[address.days.length - 1]!, 1)
    const from = new Date(Math.max(address.days[0]!.getTime(), nextQuarter))
    return findCommonFreeTime({
      people, from, to: rangeEnd, minutes,
      // The reader's own hours stand in for somebody who set none.
      fallbackHours: own.hours,
      allDay: localDate,
    })
  }, [address.days, minutes, nextQuarter, own.hours, people])
  const freeBlocks = useMemo(() => layoutFreeSlots(free.slots, address.days, hours), [address.days, free.slots, hours])

  // The meeting being scheduled: its time, and any address a doorway brought (a client's).
  const [scheduling, setScheduling] = useState<{ start: Date; end: Date; guests: string[] } | null>(null)
  const [invited, setInvited] = useState<number | null>(null)
  const startMeeting = (slot: { start: Date; end: Date } | null, guests: string[] = []) => {
    // A free stretch is usually longer than the meeting: the meeting opens at its start.
    // With no free stretch to offer, the next full hour.
    const nextHour = new Date(Math.ceil(now.getTime() / (4 * QUARTER_MS)) * 4 * QUARTER_MS)
    const start = slot?.start ?? free.slots[0]?.start ?? nextHour
    setInvited(null)
    setScheduling({ start, end: new Date(start.getTime() + minutes * 60_000), guests })
  }

  const locale = i18n.language
  const formats = useMemo(() => ({
    grid: {
      date: new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }),
      day: new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric' }),
      time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    } satisfies AvailabilityFormats,
    heading: new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }),
    letter: new Intl.DateTimeFormat(locale, { weekday: 'narrow' }),
    range: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
  }), [locale])

  // Calendars kept in Nessie: the team's and the projects' as rows above the people, the reader's own on their row.
  const calendars = useMemo(() => week.data?.calendars ?? [], [week.data])
  const calendarLanes = useMemo(() => layoutCalendars(calendars, address.days, hours), [address.days, calendars, hours])
  const changeable = useMemo(() => calendars.filter((calendar) => calendar.canChange), [calendars])
  const ownCalendar = calendars.find((calendar) => calendar.mine)
  const ownEvents = useMemo(() => new Set(ownCalendar?.events.map((event) => event.id) ?? []), [ownCalendar])
  const calendarName = useCallback((calendar: NessieCalendar) =>
    (calendar.kind === 'person' ? t('nessie.kind.person') : calendar.name ?? ''), [t])
  const [draft, setDraft] = useState<NessieEventDraft | null>(null)
  // One calendar, when the menu's row for it was pressed: its own lane, and the people its events name.
  const focused = calendars.find((calendar) => calendar.id === address.calendar) ?? null
  const shownLanes = focused ? calendarLanes.filter((lane) => lane.calendar.id === focused.id) : calendarLanes
  const shownRows = !focused ? rows : rows.filter((row) => (focused.kind === 'person' ? row.self
    : focused.events.some((event) => event.everyone || event.attendees.includes(row.userId))))
  // One of the reader's own accounts, when the menu's row for it was pressed: their own week is its calendar.
  const directory = useCalendarDirectory(teamId)
  const account = directory.data?.accounts.find((held) => held.id === searchParams.get('account')) ?? null
  /** Back to the overview: everyone, every calendar. */
  const showAllCalendars = () => setSearchParams((current) => {
    const next = new URLSearchParams(current)
    if (next.has('account')) for (const name of ['account', 'people', 'view']) next.delete(name)
    next.delete('calendar')
    return next
  }, { replace: true, state })
  const addEvent = (calendar: NessieCalendar) => {
    // A new event opens on the next full hour of the day on screen, or of today.
    const base = todayShown ? now : address.days[0]!
    const start = todayShown ? new Date(Math.ceil(base.getTime() / (4 * QUARTER_MS)) * 4 * QUARTER_MS)
      : new Date(base.getFullYear(), base.getMonth(), base.getDate(), 9)
    setDraft({ calendarId: calendar.id, start, end: new Date(start.getTime() + minutes * 60_000) })
  }
  const openEvent = (calendar: NessieCalendar, event: NessieCalendarEvent) =>
    setDraft({ calendarId: calendar.id, event, start: new Date(event.start), end: new Date(event.end) })

  // The page's own tools for an assistant (WebMCP): what is drawn here, and these two handlers.
  const rootRef = useRef<HTMLDivElement | null>(null)
  const snapshot = useMemo((): TeamCalendarSnapshot | null => (week.data ? {
    view: address.view, from: new Date(address.from), to: new Date(address.to), meetingMinutes: minutes,
    everyone: address.people === null, roster, people, free, nameOf, calendars, calendarId: focused?.id ?? null,
  } : null), [address.from, address.people, address.to, address.view, calendars, focused?.id, free, minutes, nameOf,
    people, roster, week.data])
  useTeamCalendarSiteAgent(rootRef, snapshot, { show: address.show, openFreeTime: (slot) => startMeeting(slot) })

  // A doorway elsewhere (a client's page) asks for a meeting once, with that client as a guest.
  const meetingIntent = useConsumedIntents(MEETING_INTENT, { enabled: Boolean(week.data) })
  const scheduledArrival = useRef(0)
  useEffect(() => {
    if (meetingIntent.values.schedule !== '1' || scheduledArrival.current === meetingIntent.serial) return
    scheduledArrival.current = meetingIntent.serial
    startMeeting(null, guestAddressesOf(meetingIntent.values.guest ?? ''))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- use the meeting defaults from this arrival
  }, [meetingIntent.serial, meetingIntent.values])

  const weekView = address.view === 'week'
  const first = address.days[0]!
  const last = address.days[address.days.length - 1]!
  const heading = weekView
    ? t('weekRange', { start: formats.range.format(first), end: formats.range.format(last) })
    : formats.heading.format(first)
  const self = people.find((person) => person.self)

  return (
    <div className="tcal" data-layout={phone ? 'single' : 'split'} ref={rootRef}>
      <div className="tcal-toolbar">
        <div className="tcal-dates">
          <button aria-label={t(weekView ? 'previousWeek' : 'previousDay')} className="admin-button tcal-arrow"
            onClick={() => address.step(-1)} type="button">
            <ChevronLeft aria-hidden="true" size={16} strokeWidth={1.8} />
          </button>
          <p aria-live="polite" className="tcal-heading">{heading}</p>
          <button aria-label={t(weekView ? 'nextWeek' : 'nextDay')} className="admin-button tcal-arrow"
            onClick={() => address.step(1)} type="button">
            <ChevronRight aria-hidden="true" size={16} strokeWidth={1.8} />
          </button>
          {todayShown ? null : (
            <button className="admin-button" onClick={() => address.setDay(today)} type="button">{t('today')}</button>
          )}
        </div>
        <div className="tcal-controls">
          <TabBar<CalendarView>
            ariaLabel={t('view.label')}
            collapse="never"
            fullWidth={phone}
            items={CALENDAR_VIEWS.map((view) => ({ label: t(`view.${view}`), value: view }))}
            onChange={address.setView}
            role="radiogroup"
            value={address.view}
          />
          <TabBar<MeetingLength>
            ariaLabel={t('freeTime.length')}
            collapse="never"
            fullWidth={phone}
            items={MEETING_LENGTHS.map((value) => ({ label: t(`freeTime.minutes.${value}`), value }))}
            onChange={setLength}
            role="radiogroup"
            value={length}
          />
          {roster.length > 0 ? (
            <PeopleFilter colours={colours} onChange={address.setPeople} roster={roster} selected={address.people} />
          ) : null}
          <button className="admin-button admin-button-primary" disabled={!week.data}
            onClick={() => startMeeting(null)} type="button">
            {t('schedule.open')}
          </button>
        </div>
      </div>

      {/* On a phone, a day at a time: its week as a strip, a tap away from any other day of it. */}
      {phone && !weekView ? (
        <div className="tcal-daystrip">
          {Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(first), index)).map((day) => (
            <button
              aria-label={formats.heading.format(day)}
              aria-pressed={dayKey(day) === dayKey(first)}
              className="tcal-daystrip-day"
              data-today={dayKey(day) === todayKey ? '' : undefined}
              key={dayKey(day)}
              onClick={() => address.setDay(day)}
              type="button"
            >
              <span aria-hidden="true" className="tcal-daystrip-letter">{formats.letter.format(day)}</span>
              <span aria-hidden="true" className="tcal-daystrip-date">{day.getDate()}</span>
            </button>
          ))}
        </div>
      ) : null}

      {invited === null ? null : (
        <p className="tcal-created" role="status">
          {invited === 0 ? t('schedule.createdAlone') : t('schedule.createdInvited', { count: invited })}
        </p>
      )}

      {focused || account ? (
        <p className="tcal-focus" data-calendar-focus={focused?.id ?? account?.id}>
          <span className="tcal-focus-name">{focused ? calendarName(focused) : account?.account}</span>
          <span className="tcal-who-note">
            {focused ? t(`nessie.kind.${focused.kind}`) : t(`nessie.provider.${account?.provider ?? 'google'}`)}
          </span>
          {focused?.canChange ? (
            <button className="admin-button" onClick={() => addEvent(focused)} type="button">{t('nessie.addEvent')}</button>
          ) : null}
          <button className="admin-button" onClick={showAllCalendars} type="button">{t('nessie.showAll')}</button>
        </p>
      ) : null}

      {week.isError && !week.data ? (
        <div className="tcal-state" role="alert">
          <p>{t('error')}</p>
          <button className="admin-button" onClick={() => void week.refetch()} type="button">{t('tryAgain')}</button>
        </div>
      ) : week.isLoading && !week.data ? (
        <p className="tcal-state">{t('loading')}</p>
      ) : (
        <>
          <AvailabilityGrid
            colours={colours}
            days={address.days}
            formats={formats.grid}
            calendars={{ lanes: shownLanes, onAdd: addEvent, onEdit: openEvent }}
            // When everyone is free together is the overview's question, not one calendar's.
            free={focused ? undefined : { blocks: freeBlocks, checked: free.checked.length, total: people.length }}
            onEditOwn={(eventId) => {
              const event = ownCalendar?.events.find((candidate) => candidate.id === eventId)
              if (ownCalendar && event) openEvent(ownCalendar, event)
            }}
            ownEvents={ownEvents}
            hours={hours}
            now={now}
            nowPercent={nowPosition(now, address.days, hours)}
            // A name opens that person's week: one row, seven days.
            onOpenPerson={address.openPersonWeek}
            onPickSlot={(slot) => startMeeting(slot)}
            rows={shownRows}
            statuses={statuses}
            team={team}
            todayKey={todayKey}
          />
          <ul aria-label={t('legend.label')} className="tcal-legend">
            {LEGEND.map((key) => (
              <li data-legend={key} key={key}><span aria-hidden="true" className="tcal-legend-mark" />{t(`legend.${key}`)}</li>
            ))}
          </ul>
          <OwnCalendarPanel now={now} self={self} />
          <CalendarsSection
            calendarName={calendarName}
            calendars={calendars}
            hasProviderCalendar={(self?.connections?.length ?? 0) > 0}
            onAddEvent={addEvent}
          />
        </>
      )}

      {draft && changeable.length > 0 ? (
        <NessieEventDialog
          calendarName={calendarName}
          calendars={changeable}
          draft={draft}
          // A change of what is being edited is a new dialog, with that event's own values.
          key={draft.event?.id ?? `new:${draft.calendarId}:${draft.start.getTime()}`}
          onClose={() => setDraft(null)}
          people={roster}
        />
      ) : null}

      {scheduling ? (
        <ScheduleMeetingDialog
          guests={scheduling.guests}
          // The people on screen are the meeting's teammates; the organiser is on their own event already.
          onClose={() => setScheduling(null)}
          onCreated={(count) => { setScheduling(null); setInvited(count) }}
          people={roster.filter((person) => people.some((shown) => shown.userId === person.userId))}
          slot={scheduling}
          teamId={teamId}
        />
      ) : null}
    </div>
  )
}
