import { useMemo, useRef, useState } from 'react'
import { DndContext } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'

import {
  useChangeCalendarEvent, useCreateCalendarEvent, useLinkedEvents, useOwnOpenTickets,
} from '../../../facades/team-calendar/schedule'
import { useTeamCalendarWeek } from '../../../facades/team-calendar/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { addDays, dayKey, startOfDay } from '../team-calendar/days'
import { PLAN_VIEWS, planDays } from './calendar-address'
import { CalendarDates, DayStrip } from './CalendarDates'
import { ConnectedEventCard } from './ConnectedEventCard'
import { DayColumns } from './DayColumns'
import { DayList } from './DayList'
import type { EventStart } from './event-form'
import { MonthGrid } from './MonthGrid'
import { OwnCalendarStep } from './OwnCalendarStep'
import { awaitsAnswer, entriesOn, nextGap, ownEntries, ticketsToPlan, type PlanEntry } from './plan-entries'
import { CalendarProblem } from './CalendarProblem'
import { TICKET_MINUTES, ToPlan } from './ToPlan'
import { useCalendarPlan } from './useCalendarPlan'
import { useCalendarWords } from './useCalendarWords'
import { useDragRefused } from './useDragRefused'
import { usePlanDrag, type DraggedTicket } from './usePlanDrag'
import { namesOn, type PlanSnapshot } from './plan-site-agent'
import { usePlanSiteAgent } from './usePlanSiteAgent'
import './calendar.css'

/** How far ahead a free hour for a ticket is looked for, whichever days are on screen. */
const LOOK_AHEAD_DAYS = 28

/**
 * Mine: the person's own days, from every source they have, with what is still
 * waiting for a place in them beside it. A day or a week is planned by
 * dragging; a month and a list are for looking ahead.
 */
export const MyCalendar = ({ onNew }: { onNew: (start: EventStart) => void }) => {
  const { t } = useTranslation('calendarPlan')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? null
  const userId = me?.user.id ?? ''
  const openRoute = useOpenRoute()
  const words = useCalendarWords()
  const plan = useCalendarPlan(PLAN_VIEWS, 'week', 'day')
  const { now, todayKey, days, view, single } = plan
  const onlyMe = useMemo(() => (userId ? [userId] : null), [userId])
  const week = useTeamCalendarWeek(teamId, plan.from, plan.to, onlyMe)
  const ahead = useLinkedEvents(teamId, userId ? { person: userId } : null)
  const tickets = useOwnOpenTickets()
  const lookUntil = addDays(plan.today, LOOK_AHEAD_DAYS)
  const soon = useTeamCalendarWeek(
    (tickets.data?.length ?? 0) > 0 ? teamId : null, plan.today.toISOString(), lookUntil.toISOString(), onlyMe,
  )
  const change = useChangeCalendarEvent()
  const create = useCreateCalendarEvent()
  const refused = useDragRefused()

  // Where something was just dropped, until the calendar that says so has been read again.
  const [moved, setMoved] = useState<ReadonlyMap<string, { start: Date; end: Date }>>(new Map())
  const settle = (id: string) => setMoved((current) => {
    const next = new Map(current)
    next.delete(id)
    return next
  })
  const named = useMemo(() => ({ untitled: t('untitled'), busy: t('kind.busy'), away: t('kind.off') }), [t])
  const read = useMemo(() => (week.data ? ownEntries(week.data, named, now) : []), [named, now, week.data])
  const entries = useMemo(() => (moved.size === 0 ? read
    : read.map((entry) => ({ ...entry, ...moved.get(entry.id) }))), [moved, read])
  const self = week.data?.people.find((person) => person.self)
  const hours = self?.workingHours ?? null
  const roster = week.data?.roster ?? []

  const asks = ahead.events.filter((event) => awaitsAnswer(event, userId, now))
  // What is set aside further on counts too: a ticket planned for next week is not waiting for a place.
  const known = useMemo(() => [...entries, ...ahead.events.filter((event) => event.task).map((event): PlanEntry => ({
    id: event.id, kind: event.kind, title: event.title, start: new Date(event.start), end: new Date(event.end),
    allDay: event.allDay, canChange: false, event,
  }))], [ahead.events, entries])
  const toPlan = useMemo(() => ticketsToPlan(tickets.data ?? [], known, { now, until: addDays(startOfDay(now), 7) }),
    [known, now, tickets.data])

  const setAside = (ticket: DraggedTicket, span: { start: Date; end: Date }) => create.mutate({ calendarId: 'mine', event: {
    kind: 'block', title: ticket.title, taskId: ticket.id, start: span.start.toISOString(), end: span.end.toISOString(),
  } }, { onError: refused(ticket.title) })
  const move = (entry: PlanEntry, span: { start: Date; end: Date }) => {
    setMoved((current) => new Map(current).set(entry.id, span))
    void change.mutateAsync({
      eventId: entry.id, patch: { start: span.start.toISOString(), end: span.end.toISOString() },
    })
      .then(() => week.refetch(), refused(words.titleOf(entry.event ?? entry))).finally(() => settle(entry.id))
  }
  const drag = usePlanDrag({ onMove: move, onPlan: setAside })

  const anchor = useRef<HTMLElement | null>(null)
  const [connected, setConnected] = useState<PlanEntry | null>(null)
  const open = (entry: PlanEntry, element: HTMLElement) => {
    if (entry.to) { void openRoute(entry.to); return }
    anchor.current = element
    setConnected(entry)
  }
  const startAt = (start: Date) => onNew({ kind: 'event', calendarId: 'mine', start, end: new Date(start.getTime() + 60 * 60_000) })
  /** The next free hour from now, or from the day on screen when that is later. */
  const planTicket = (ticket: { id: string; title: string | null; projectId: string | null }) => {
    const from = plan.day > now ? plan.day : now
    const first = startOfDay(from)
    const nextMorning = (hour: number) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + 1, hour)
    // Only days that have been read can be called free: the weeks ahead, or what is on screen when that is further on.
    const near = soon.data && from < lookUntil ? soon.data : null
    const searched = near ? Array.from({ length: LOOK_AHEAD_DAYS }, (_, index) => addDays(plan.today, index)) : days
    const gap = nextGap(near ? ownEntries(near, named, now) : entries, hours,
      searched.filter((day) => day >= first), from, TICKET_MINUTES) ?? { start: nextMorning(9), end: nextMorning(10) }
    const title = ticket.title ?? t('untitled')
    onNew({ kind: 'block', calendarId: 'mine', title, task: { id: ticket.id, title }, projectId: ticket.projectId ?? '', ...gap })
  }

  const root = useRef<HTMLDivElement>(null)
  const drawn = useMemo((): PlanSnapshot | null => (week.data ? {
    part: 'mine', view, from: plan.from, to: plan.to,
    items: entries.map((entry) => ({ entry, people: namesOn(entry, week.data?.roster ?? [], words) })),
    toPlan: [...toPlan.late, ...toPlan.due, ...toPlan.later].map((ticket) => ({
      id: ticket.id, title: ticket.title ?? t('untitled'), projectId: ticket.projectId, due: ticket.dueDate ?? null,
    })),
  } : null), [entries, plan.from, plan.to, t, toPlan, view, week.data, words])
  usePlanSiteAgent(root, drawn, {
    show: plan.show, open: (entry) => { if (entry.to) void openRoute(entry.to) },
    begin: (start) => onNew({ calendarId: 'mine', ...start }),
  })

  const none: ReadonlyMap<string, string> = useMemo(() => new Map(), [])
  const shared = { entries, todayKey, words, warnings: none, drag, onOpen: open }
  const openDay = (day: Date) => plan.show(single ? { day } : { view: 'day', day })
  const marked = useMemo(() => {
    const strip = planDays('week', plan.day)
    return new Set(strip.filter((day) => entriesOn(entries, day).timed.length > 0).map(dayKey))
  }, [entries, plan.day])

  return (
    <DndContext {...drag.context}>
      <div className="cal" data-layout={single ? 'single' : 'split'} ref={root}>
        <CalendarDates plan={plan} views={PLAN_VIEWS} words={words} />
        <OwnCalendarStep self={self} />
        {single && view === 'day' ? <DayStrip marked={marked} plan={plan} words={words} /> : null}
        <CalendarProblem query={week}>
          <div className="cal-mine">
            <div className="cal-main">
              {view === 'day' || view === 'week' ? (
                <DayColumns {...shared} chosen={plan.day} days={days} hours={hours} now={now} onCreate={startAt}
                  onDay={view === 'week' ? (day) => plan.show({ view: 'day', day }) : undefined} />
              ) : view === 'month' ? (
                <>
                  <MonthGrid {...shared} days={days} onDay={openDay} shown={plan.day} single={single} />
                  {single ? <DayList days={[plan.day]} empty={t('list.free')} entries={entries} onOpen={open} people={roster}
                    todayKey={todayKey} warnings={none} words={words} /> : null}
                </>
              ) : (
                <DayList days={days} empty={t('list.free')} entries={entries} onDay={(day) => plan.show({ view: 'day', day })}
                  onOpen={open} people={roster} todayKey={todayKey} warnings={none} words={words} />
              )}
            </div>
            <ToPlan asks={asks} onPlan={planTicket} tickets={toPlan} words={words} />
          </div>
        </CalendarProblem>
        <ConnectedEventCard anchorRef={anchor} entry={connected} onClose={() => setConnected(null)} words={words} />
      </div>
    </DndContext>
  )
}
