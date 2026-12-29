import type { TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useOwnCalendar } from '../team-calendar/useOwnCalendar'
import { calendarPath } from './calendar-address'

/**
 * The one thing that would make the reader's own days more complete, while
 * there is one: an account that needs them, a calendar to connect, or their
 * working hours, which are what "free" is counted from. Done in Set up.
 */
export const OwnCalendarStep = ({ self }: { self: TeamCalendarPerson | undefined }) => {
  const { t } = useTranslation('calendarPlan')
  const own = useOwnCalendar(self)
  if (!self) return null
  const asks = own.attention.find((connection) => connection.state !== 'unavailable')
  const step = asks ? 'attention' : self.calendar === 'not_connected' && own.offered ? 'connect' : !self.workingHours ? 'hours' : null
  if (!step) return null
  return (
    <p className="cal-step" data-step={step}>
      <span>{t(`ownStep.${step}`, { account: asks?.account ?? '' })}</span>
      <Link to={calendarPath({ tab: 'setup', part: 'own' })}>{t(`ownStep.do.${step}`)}</Link>
    </p>
  )
}
