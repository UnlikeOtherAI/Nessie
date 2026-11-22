import { useTranslation } from 'react-i18next'

import { TeamCalendarView } from '../../components/features/team-calendar/TeamCalendarView'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'

/**
 * Clients › Calendar (`/comms/calendar`): who in the team is free, on one
 * page. The work doorway to the team's week
 * (docs/standards/team-calendar.md); the family draws the same read as its
 * own Calendar.
 */
export const CommsCalendarPage = () => {
  const { t } = useTranslation('teamCalendar')
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('title')} />
      <PageBody><TeamCalendarView /></PageBody>
    </div>
  )
}
