import { familyViewer, presentationOf } from '../../navigation/family-sections'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { WeekPage } from './WeekPage'
import { YoungDayPage } from './YoungDayPage'

/**
 * The family calendar, as the person looking is shown it
 * (docs/plans/2026-12-22-family-redesign/calendar.md): a grown-up's seven
 * days for everyone, a child's "My week", and a young child's one screen of
 * today. One address for all three; the presentation changes what is drawn,
 * never what the server lets the person read or change.
 */
export const FamilyCalendarPage = () => {
  const { me } = useAuthSession()
  const presentation = presentationOf(familyViewer(me))
  return presentation === 'young' ? <YoungDayPage /> : <WeekPage child={presentation === 'child'} />
}
