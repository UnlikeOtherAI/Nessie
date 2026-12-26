import { useState } from 'react'
import type { NessieEventKind } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useLinkedEvents, usePlanningSetup, type LinkedThing } from '../../../facades/team-calendar/schedule'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useSectionFeatures } from '../../../providers/useSectionFeatures'
import { SectionLabel } from '../../primitives/SectionLabel'
import { TabBar } from '../../primitives/TabBar'
import { LoadMoreButton } from '../../shared/LoadMoreButton'
import { CalendarProblem } from './CalendarProblem'
import { EntryRow } from './DayList'
import { EventDialog } from './EventDialog'
import { nextSpan, type EventStart } from './event-form'
import { entryOfEvent } from './plan-entries'
import { useNow } from './useCalendarPlan'
import { useCalendarWords } from './useCalendarWords'
import './calendar.css'

const WHEN = ['ahead', 'past'] as const

/**
 * What is planned for one thing, on that thing's own page: a project, a
 * ticket, a customer, a crew, a place or a van. What is ahead first, what is
 * over one press away, and a new one that already knows what it is for.
 * Nothing for a person whose team does not open the calendar to them.
 */
export const PlannedEvents = (props: PlannedEventsProps) => {
  const { enabled } = useSectionFeatures()
  return enabled('comms') ? <Planned {...props} /> : null
}

type PlannedEventsProps = {
  thing: LinkedThing
  /** What an event planned from here already knows. */
  start: Partial<EventStart>
  /** The project whose page this is on, for a thing that belongs to one: rows leave its name out. */
  within?: string | null | undefined
  className?: string | undefined
}

const Planned = ({ thing, start, within, className = '' }: PlannedEventsProps) => {
  const { t } = useTranslation('calendarPlan')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? null
  const userId = me?.user.id ?? null
  const words = useCalendarWords()
  const now = useNow()
  const openRoute = useOpenRoute()
  const [when, setWhen] = useState<(typeof WHEN)[number]>('ahead')
  const linked = useLinkedEvents(teamId, { ...thing, when })
  const setup = usePlanningSetup(teamId)
  const [creating, setCreating] = useState<EventStart | null>(null)
  const known = new Set([...Object.values(thing), ...(within ? [within] : [])])

  // Somebody who does not plan the team's shifts can still set aside time of
  // their own for a project, a ticket or a customer.
  const kind: NessieEventKind | null = setup.data?.canPlan ? 'shift'
    : setup.data && (start.projectId || start.task || start.client) ? 'block' : null
  const plan = () => {
    if (!kind) return
    setCreating({
      kind, calendarId: kind === 'shift' ? setup.data?.scheduleCalendarId ?? 'schedule' : 'mine', ...nextSpan(kind, now), ...start,
    })
  }
  return (
    <section aria-label={t('planned.title')} className={`cal cal-planned ${className}`}>
      <div className="cal-planned-head">
        <SectionLabel as="h2" size="sm">{t('planned.title')}</SectionLabel>
        <TabBar ariaLabel={t('planned.when')} collapse="never" items={WHEN.map((value) => ({ label: t(`planned.${value}`), value }))}
          onChange={setWhen} role="radiogroup" value={when} />
        {kind ? (
          <button className="admin-button" onClick={plan} type="button">{t(kind === 'shift' ? 'new.shift' : 'plan.plan')}</button>
        ) : null}
      </div>
      <CalendarProblem query={linked}>
        {linked.events.length === 0 ? <p className="cal-empty">{t(`planned.none.${when}`)}</p> : (
          <ul className="cal-rows">
            {linked.events.map((event) => (
              <EntryRow entry={entryOfEvent(event, { userId, canChange: false, now })} key={event.id} known={known}
                onOpen={(entry) => { if (entry.to) void openRoute(entry.to) }} people={linked.people} words={words} />
            ))}
          </ul>
        )}
        <LoadMoreButton query={linked}>{t('planned.more')}</LoadMoreButton>
      </CalendarProblem>
      {creating ? <EventDialog onClose={() => setCreating(null)} start={creating} /> : null}
    </section>
  )
}
