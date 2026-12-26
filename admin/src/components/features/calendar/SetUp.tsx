import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { FirstHours } from '../../../facades/team-calendar/availability-settings'
import { useTeamCalendarWeek } from '../../../facades/team-calendar/hooks'
import { usePlanningSetup, type CalendarResourceKind } from '../../../facades/team-calendar/schedule'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { TabBar } from '../../primitives/TabBar'
import { CalendarsSection } from '../team-calendar/CalendarsSection'
import { OwnCalendarPanel } from '../team-calendar/OwnCalendarPanel'
import { SETUP_PARTS, type SetupPart } from './calendar-address'
import { CalendarPlanners } from './CalendarPlanners'
import { CalendarProblem } from './CalendarProblem'
import { nextSpan, type EventStart } from './event-form'
import { ResourceList } from './ResourceLists'
import { useNow } from './useCalendarPlan'
import { useCalendarWords } from './useCalendarWords'
import '../team-calendar/team-calendar.css'
import './calendar.css'

/**
 * Set up: what the other three parts are made of. The reader's own calendar,
 * hours and days off; the calendars kept in Nessie and who changes them; and
 * the crews, places and vehicles shifts are planned with.
 */
export const SetUp = ({ firstHours, part, onPart, onNew, onNewResource }: {
  firstHours: FirstHours
  part: SetupPart
  onPart: (part: SetupPart) => void
  onNew: (start: EventStart) => void
  onNewResource: (kind: CalendarResourceKind) => void
}) => {
  const { t } = useTranslation('calendarPlan')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? null
  const userId = me?.user.id ?? null
  const words = useCalendarWords()
  const now = useNow()
  const setup = usePlanningSetup(teamId)
  const onlyMe = useMemo(() => (userId ? [userId] : null), [userId])
  // Which of the reader's accounts are shown, and which need a step, is the week read's to say.
  const range = setup.data ?? { from: '', to: '' }
  const personal = part === 'own' || part === 'calendars'
  const week = useTeamCalendarWeek(setup.data && personal ? teamId : null, range.from, range.to, onlyMe)
  const self = week.data?.people.find((person) => person.self)
  return (
    <div className="cal">
      <TabBar<SetupPart> ariaLabel={t('setup.label')} items={SETUP_PARTS.map((value) => ({
        label: t(`setup.${value}`), value,
        ...(setup.data && value !== 'own' && value !== 'calendars' && setup.data[value].length > 0 ? { count: setup.data[value].length } : {}),
      }))} onChange={onPart} role="radiogroup" value={part} />
      <CalendarProblem query={part === 'own' && setup.data ? week : setup}>
        {part === 'own' ? <OwnCalendarPanel firstHours={firstHours} now={now} self={self} />
          : !setup.data ? null
            : part === 'calendars' ? (
              <>
                <CalendarsSection
                  calendarName={words.calendarName} calendars={setup.data.calendars}
                  hasProviderCalendar={(self?.connections?.length ?? 0) > 0}
                  onAddEvent={(calendar) => onNew({ kind: 'event', calendarId: calendar.id, ...nextSpan('event', now) })}
                />
                <CalendarPlanners calendars={setup.data.calendars} people={setup.data.people} words={words} />
              </>
            ) : <ResourceList kind={part} onNew={() => onNewResource(part)} setup={setup.data} words={words} />}
      </CalendarProblem>
    </div>
  )
}
