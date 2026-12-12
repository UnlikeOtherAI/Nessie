import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useTeamCalendarWeek } from '../../facades/team-calendar/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { CalendarEntry } from '../calendar/CalendarEntry'
import { addDays, entryPeopleOf, startOfWeek } from '../../components/features/team-calendar/days'
import { layoutWeek } from '../calendar/week'
import { HomeCard, HomeCardLink } from './HomeCard'
import '../calendar/family-calendar.css'

/**
 * Today: the day's entries from the week the family shares, earliest first,
 * through the Calendar's own read (`useTeamCalendarWeek`, the same week the
 * Calendar opens on, so it paints at once) and its own row. A person who has
 * not connected a calendar is offered it once, where Me connects it.
 */
export const TodayCard = ({ connectsOwn, now }: { connectsOwn: boolean; now: Date }) => {
  const { t, i18n } = useTranslation('family-home')
  const { me } = useAuthSession()
  const openRoute = useOpenRoute()
  const weekStart = startOfWeek(now)
  const from = weekStart.toISOString()
  const to = addDays(weekStart, 7).toISOString()
  const week = useTeamCalendarWeek(me?.context.teamId ?? null, from, to)
  const people = useMemo(() => entryPeopleOf(week.data?.people ?? []), [week.data])
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const entries = layoutWeek(week.data, [today])[0]?.entries ?? []
  const time = useMemo(() => new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }), [i18n.language])
  const self = week.data?.people.find((person) => person.self)

  return (
    <HomeCard
      action={<HomeCardLink label={t('today.week')} testId="fhome-today-week" to="/family/calendar" />}
      className="fhome-today"
      failed={week.isError && !week.data}
      loading={week.isPending}
      onRetry={() => void week.refetch()}
      testId="fhome-today"
      title={t('today.title')}
    >
      {entries.length === 0 ? <p className="fhome-quiet" data-testid="fhome-today-empty">{t('today.empty')}</p> : (
        <div className="fcal-day-entries fhome-today-entries" role="list">
          {entries.map((entry) => (
            <CalendarEntry
              entry={entry}
              key={entry.key}
              person={entry.userId ? people.get(entry.userId) ?? null : null}
              timeFormat={time}
            />
          ))}
        </div>
      )}
      {connectsOwn && self?.calendar === 'not_connected' ? (
        <button className="fhome-line-button" data-testid="fhome-today-connect" onClick={() => void openRoute('/family/me')}
          type="button">
          {t('today.connect')}
        </button>
      ) : null}
    </HomeCard>
  )
}
