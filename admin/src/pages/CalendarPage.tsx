import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'

import {
  CALENDAR_PATH, CALENDAR_TABS, calendarEventPath, calendarTabOf, PLAN_VIEWS, SETUP_PARTS,
  type CalendarTab, type PlanView, type SetupPart,
} from '../components/features/calendar/calendar-address'
import { EventDialog } from '../components/features/calendar/EventDialog'
import { newPlanSpan, type EventStart } from '../components/features/calendar/event-form'
import { MyCalendar } from '../components/features/calendar/MyCalendar'
import { NewResourceDialog } from '../components/features/calendar/ResourceLists'
import { SetUp } from '../components/features/calendar/SetUp'
import { ShiftsView } from '../components/features/calendar/ShiftsView'
import { useCalendarPlan } from '../components/features/calendar/useCalendarPlan'
import { TeamCalendarHelpRail } from '../components/features/team-calendar/TeamCalendarHelpRail'
import { TeamCalendarView } from '../components/features/team-calendar/TeamCalendarView'
import { TabBar } from '../components/primitives/TabBar'
import { HelpRailLayout, useHelpRail } from '../components/shared/HelpRail'
import { PageBody } from '../components/shared/PageBody'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useFirstWorkingHours } from '../facades/team-calendar/availability-settings'
import { usePlanningSetup, type CalendarResourceKind } from '../facades/team-calendar/schedule'
import { useRedirect } from '../navigation/redirect'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTabParam } from '../navigation/useTabParam'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useToasts } from '../providers/ToastProvider'

/**
 * What belongs to one part of the page and not the next. The day stays:
 * another part of the same day is the next question.
 */
const PART_PARAMS = ['view', 'by', 'part', 'people', 'calendar', 'account', 'length'] as const

/** A week of shift rows does not fit on a phone. */
const PHONE_SHIFT_VIEWS: readonly PlanView[] = ['day', 'list', 'month']

/**
 * Calendar (`/calendar`): one person's days, the team's free time, the team's
 * shifts, and what those are made of, a tab each
 * (docs/standards/nessie-calendars.md, docs/standards/team-calendar.md). It
 * hosts the one dialog that adds to any calendar, so a new event starts the
 * same from every part.
 */
export const CalendarPage = () => {
  const { t } = useTranslation('calendarPlan')
  const { t: team } = useTranslation('teamCalendar')
  const { me } = useAuthSession()
  const [params] = useSearchParams()
  const { state } = useLocation()
  const redirect = useRedirect()
  const openRoute = useOpenRoute()
  const { pushToast } = useToasts()
  const help = useHelpRail('team-calendar')
  const setup = usePlanningSetup(me?.context.teamId ?? null)
  const [tab, setTab] = useTabParam<CalendarTab>('tab', CALENDAR_TABS, 'mine', { clears: PART_PARAMS })
  const [part, setPart] = useTabParam<SetupPart>('part', SETUP_PARTS, 'own')
  const firstHours = useFirstWorkingHours()
  const plan = useCalendarPlan(PLAN_VIEWS, 'week', 'day', tab === 'shifts' ? PHONE_SHIFT_VIEWS : PLAN_VIEWS)
  const phone = plan.single
  const [creating, setCreating] = useState<EventStart | null>(null)
  const [adding, setAdding] = useState<CalendarResourceKind | null>(null)

  // An address from before the page had parts opens the one it meant, and says so from then on:
  // what named it (a request for a meeting) is used up as soon as it is read.
  const meant = calendarTabOf(params)
  const settled = meant === tab
  useEffect(() => {
    if (settled) return
    const next = new URLSearchParams(params)
    next.set('tab', meant)
    redirect(`${CALENDAR_PATH}?${next}`, { state })
  }, [meant, params, redirect, settled, state])

  const canPlan = setup.data?.canPlan ?? false
  const begin = useCallback((start: EventStart) => setCreating(start), [])
  const resource: CalendarResourceKind | null = tab === 'setup' && (part === 'crews' || part === 'places' || part === 'bookables') ? part : null
  const actions: PageHeaderAction[] = tab === 'mine' ? [{
    id: 'new', label: t('new.any'), icon: 'plus', primary: true, priority: 3,
    onSelect: () => begin({ kind: 'event', calendarId: 'mine', ...newPlanSpan('event', plan, new Date()) }),
  }] : tab === 'shifts' && canPlan ? [{
    id: 'new', label: t('new.shift'), icon: 'plus', primary: true, priority: 3,
    onSelect: () => begin({ kind: 'shift', calendarId: setup.data?.scheduleCalendarId ?? 'schedule',
      ...newPlanSpan('shift', plan, new Date()) }),
  }] : resource && canPlan ? [{
    // The part on screen says what is new, where a phone has no room to.
    id: 'new', label: phone ? t('new.any') : t(`resource.new.${resource}`), title: t(`resource.new.${resource}`),
    icon: 'plus', primary: true, priority: 3, onSelect: () => setAdding(resource),
  }] : []

  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<TeamCalendarHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}>
      <ScreenHeader actions={actions} title={team('title')} />
      <PageBody>
        <div className="cal-page">
          <TabBar<CalendarTab> ariaLabel={t('tab.label')} idPrefix="calendar" items={CALENDAR_TABS.map((value) => ({ label: t(`tab.${value}`), value }))}
            onChange={setTab} role="tablist" value={tab} />
          <div aria-labelledby={`calendar-tab-${tab}`} id={`calendar-tabpanel-${tab}`} role="tabpanel">
            {!settled ? null
              : tab === 'mine' ? <MyCalendar onNew={begin} plan={plan} />
                : tab === 'team' ? <TeamCalendarView onNew={begin} />
                  : tab === 'shifts' ? <ShiftsView onNew={begin} plan={plan} />
                    : <SetUp firstHours={firstHours} onNew={begin} onNewResource={setAdding}
                      onPart={setPart} part={part} />}
          </div>
        </div>
      </PageBody>
      {creating ? (
        <EventDialog onClose={() => setCreating(null)} start={creating}
          // What was added may be on a day that is not on screen, so the way to it is offered.
          onSaved={({ id, title, when }) => pushToast({
            title: t('saved.added'), body: [title, when].join(' · '), actionLabel: t('open'),
            onOpen: () => { void openRoute(calendarEventPath(id)) },
          })} />
      ) : null}
      {adding ? <NewResourceDialog kind={adding} onClose={() => setAdding(null)} /> : null}
    </HelpRailLayout>
  )
}
