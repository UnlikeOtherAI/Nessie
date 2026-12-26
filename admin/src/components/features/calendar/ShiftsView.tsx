import { useCallback, useMemo, useRef, useState } from 'react'
import { DndContext } from '@dnd-kit/core'
import { openPlaces, type NessieCalendarEvent, type NessieEventPatch, type ScheduleCheck } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useTeamCalendarWeek } from '../../../facades/team-calendar/hooks'
import { useCalendarSchedule, useChangeCalendarEvent } from '../../../facades/team-calendar/schedule'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { TabBar } from '../../primitives/TabBar'
import { ActionMenuButton } from '../../shared/ActionMenuButton'
import { EmptyState } from '../../shared/EmptyState'
import { dayKey } from '../team-calendar/days'
import {
  calendarBookablePath, calendarCrewPath, calendarEventPath, calendarPath, calendarPlacePath, planDays,
  PLAN_VIEWS, SHIFT_ROWS, type PlanView, type ShiftRowsBy,
} from './calendar-address'
import { CalendarDates, DayStrip } from './CalendarDates'
import { CalendarProblem } from './CalendarProblem'
import { CopyWeekDialog } from './CopyWeekDialog'
import { DayList } from './DayList'
import type { EventStart } from './event-form'
import { MonthGrid } from './MonthGrid'
import { PlanBar } from './PlanBar'
import { canMove, changeableCalendars, entryOfEvent, type PlanEntry } from './plan-entries'
import { ShiftBoard, type BoardShared } from './ShiftBoard'
import { ShiftDay, ShiftDayCards } from './ShiftDay'
import {
  cellStart, checksOf, checksWithBusy, draftsIn, eventOnDay, hoursOf, isShiftWork, scheduledEvents, shiftRows,
  type ShiftRow,
} from './shift-rows'
import { useCalendarPlan } from './useCalendarPlan'
import { checkSentence, useCalendarWords } from './useCalendarWords'
import { useDragRefused } from './useDragRefused'
import { usePlanDrag } from './usePlanDrag'
import { namesOn, type PlanSnapshot } from './plan-site-agent'
import { usePlanSiteAgent } from './usePlanSiteAgent'
import './calendar.css'

/** A week of rows does not fit a phone, so a phone looks at a day of them, a list or a month. */
const PHONE_VIEWS: readonly PlanView[] = ['day', 'list', 'month']

/** The hours a shift starts with, when nothing on screen says otherwise. */
const SHIFT_HOURS = { from: 8, until: 16 }

/**
 * Shifts: who works where, on what and when, for the whole team. One row for
 * each person, crew, project, place or vehicle, whichever the question is
 * about; what still needs people is always the first row.
 */
export const ShiftsView = ({ onNew }: { onNew: (start: EventStart) => void }) => {
  const { t } = useTranslation('calendarPlan')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? null
  const userId = me?.user.id ?? null
  const openRoute = useOpenRoute()
  const words = useCalendarWords()
  const plan = useCalendarPlan(PLAN_VIEWS, 'week', 'day')
  const { single, now, days, todayKey } = plan
  // An address with a week opened on a phone shows that day of it.
  const view: PlanView = single && plan.view === 'week' ? 'day' : plan.view
  const [by, setBy] = useTabParam<ShiftRowsBy>('by', SHIFT_ROWS, 'person')
  const schedule = useCalendarSchedule(teamId, plan.from, plan.to)
  // People's own calendars are asked beside the plan, never before it is drawn.
  const week = useTeamCalendarWeek(schedule.data ? teamId : null, plan.from, plan.to)
  const change = useChangeCalendarEvent()
  const refused = useDragRefused()
  const [copying, setCopying] = useState(false)

  const data = schedule.data
  const events = useMemo(() => (data ? scheduledEvents(data) : []), [data])
  const byId = useMemo(() =>
    new Map([...data?.against ?? [], ...events].map((event) => [event.id, event])), [data, events])
  const eventOf = useCallback((id: string) => byId.get(id), [byId])
  const checks = useMemo(() => (data ? checksWithBusy(data, week.data?.people) : []), [data, week.data])
  const people = useMemo(() => data?.people ?? [], [data])
  const sentence = useCallback((check: ScheduleCheck) =>
    checkSentence(check, { words, people, eventOf, bookables: data?.bookables ?? [] }), [data, eventOf, people, words])
  const warnings = useMemo(() => new Map([...checksOf(checks)].map(([id, about]) => [id, about.map(sentence).join(' ')])),
    [checks, sentence])
  const rows = useMemo(() => (data ? shiftRows(data, by) : []), [by, data])
  const hours = useMemo(() => (data ? hoursOf(data, days) : new Map()), [data, days])
  const changeable = useMemo(() => changeableCalendars(data?.calendars ?? []), [data])
  const canPlan = data?.canPlan ?? false

  const open = (event: NessieCalendarEvent) => { void openRoute(calendarEventPath(event.id)) }
  const save = (event: Pick<NessieCalendarEvent, 'id' | 'title' | 'leg'>, patch: Partial<NessieEventPatch>) =>
    change.mutate({ eventId: event.id, patch }, { onError: refused(words.titleOf(event)) })
  const add = (row: string, day: Date) => onNew({
    kind: 'shift', calendarId: data?.scheduleCalendarId ?? 'schedule', ...cellStart(row, by),
    start: new Date(day.getFullYear(), day.getMonth(), day.getDate(), SHIFT_HOURS.from),
    end: new Date(day.getFullYear(), day.getMonth(), day.getDate(), SHIFT_HOURS.until),
  })
  const openRow = (row: ShiftRow) => {
    // A person opens as their whole week: shifts beside everything else they show the team.
    void openRoute(by === 'person' ? `${calendarPath({ tab: 'team', view: 'week', day: dayKey(plan.day) })}&people=${row.key}`
      : by === 'crew' ? calendarCrewPath(row.key) : by === 'place' ? calendarPlacePath(row.key)
        : by === 'project' ? `/projects/${row.key}` : calendarBookablePath(row.key))
  }

  const work = useMemo(() => events.filter(isShiftWork), [events])
  const entries = useMemo(() => work.map((event) =>
    entryOfEvent(event, { userId, canChange: canMove(event, changeable), now })), [changeable, now, userId, work])
  const openLines = new Map(work.flatMap((event) => {
    const missing = openPlaces(event)
    return missing > 0 ? [[event.id, t('mark.open', { count: missing })] as const] : []
  }))
  const drag = usePlanDrag({
    onMove: (entry, span) =>
      save(entry.event ?? entry, { start: span.start.toISOString(), end: span.end.toISOString() }),
    onPlan: () => undefined,
  })
  const board: BoardShared = {
    rows, by, people, words, warnings, todayKey, canPlan, hours, onOpen: open, onAdd: add, onRow: openRow,
    movable: (event) => canMove(event, changeable),
  }
  const root = useRef<HTMLDivElement>(null)
  const drawn = useMemo((): PlanSnapshot | null => (data ? {
    part: 'shifts', view, from: plan.from, to: plan.to, by, canPlan: data.canPlan,
    items: entries.map((entry) => ({
      entry, people: namesOn(entry, people, words), warning: warnings.get(entry.id),
      open: entry.event ? openPlaces(entry.event) : 0,
    })),
  } : null), [by, data, entries, people, plan.from, plan.to, view, warnings, words])
  usePlanSiteAgent(root, drawn, {
    show: ({ by: rows, ...change }) => plan.show({ ...change, ...(rows ? { params: { by: rows } } : {}) }),
    open: (entry) => { if (entry.to) void openRoute(entry.to) },
    begin: (start) => onNew({ calendarId: data?.scheduleCalendarId ?? 'schedule', ...start }),
  })
  const openDay = (day: Date) => plan.show(single ? { day } : { view: 'day', day })
  const listed = {
    entries, onOpen: (entry: PlanEntry) => { if (entry.event) open(entry.event) },
    open: openLines, people, todayKey, warnings, words,
  }
  const marked = new Set(planDays('week', plan.day).filter((day) => work.some((event) => eventOnDay(event, day))).map(dayKey))

  return (
    <div className="cal" data-layout={single ? 'single' : 'split'} ref={root}>
      <CalendarDates plan={{ ...plan, view }} views={single ? PHONE_VIEWS : PLAN_VIEWS} words={words}>
        {view === 'day' || view === 'week' ? (
          <TabBar<ShiftRowsBy> ariaLabel={t('rows.label')} items={SHIFT_ROWS.map((value) => ({ label: t(`rows.by.${value}`), value }))}
            onChange={setBy} role="radiogroup" value={by} />
        ) : null}
        {canPlan ? (
          <ActionMenuButton items={[
            { kind: 'item', id: 'copy', label: t('copy.open'), onSelect: () => setCopying(true) },
          ]} label={t('moreActions')} />
        ) : null}
      </CalendarDates>
      {single && view === 'day' ? <DayStrip marked={marked} plan={plan} words={words} /> : null}
      <CalendarProblem query={schedule}>
        {data && canPlan ? (
          <PlanBar checks={checks} drafts={draftsIn(data)} eventOf={eventOf} sentence={sentence} words={words} />
        ) : null}
        {data && work.length === 0 ? (
          <EmptyState title={t('shifts.none')}
            action={canPlan ? <button className="admin-button admin-button-primary" onClick={() => add('open', days[0]! > plan.today ? days[0]! : plan.today)} type="button">
              {t('new.shift')}</button> : undefined}>
            {t(canPlan ? 'shifts.noneHelp' : 'shifts.noneYet')}
          </EmptyState>
        ) : null}
        {!data || (work.length === 0 && !canPlan) ? null
          : view === 'week' ? <ShiftBoard {...board} days={days} onChange={save} onDay={openDay} />
            : view === 'day' ? (single ? <ShiftDayCards {...board} day={plan.day} /> : <ShiftDay {...board} day={plan.day} now={now} />)
              : view === 'month' ? (
                <DndContext {...drag.context}>
                  <MonthGrid days={days} drag={drag} entries={entries} onDay={openDay} onOpen={listed.onOpen}
                    shown={plan.day} single={single} todayKey={todayKey} warnings={warnings} words={words} />
                  {single ? <DayList {...listed} days={[plan.day]} empty={t('shifts.noneOnDay')} /> : null}
                </DndContext>
              ) : <DayList {...listed} days={days} empty={t('shifts.noneOnDay')} onDay={(day) => plan.show({ view: 'day', day })} />}
      </CalendarProblem>
      {copying ? (
        <CopyWeekDialog day={plan.day} onClose={() => setCopying(false)}
          onCopied={(first) => { setCopying(false); plan.setDay(first) }} words={words} />
      ) : null}
    </div>
  )
}
