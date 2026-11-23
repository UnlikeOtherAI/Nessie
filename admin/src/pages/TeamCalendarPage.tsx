import { useTranslation } from 'react-i18next'

import { TeamCalendarHelpRail } from '../components/features/team-calendar/TeamCalendarHelpRail'
import { TeamCalendarView } from '../components/features/team-calendar/TeamCalendarView'
import { HelpRailLayout, useHelpRail } from '../components/shared/HelpRail'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'

/**
 * Calendar (`/calendar`, in the Channels sidebar): who in the team is free,
 * on one page, with its guide beside it as Help. The work doorway to the
 * team's week (docs/standards/team-calendar.md); the family draws the same
 * read as its own Calendar.
 */
export const TeamCalendarPage = () => {
  const { t } = useTranslation('teamCalendar')
  const help = useHelpRail('team-calendar')
  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<TeamCalendarHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}>
      <ScreenHeader title={t('title')} />
      <PageBody><TeamCalendarView /></PageBody>
    </HelpRailLayout>
  )
}
