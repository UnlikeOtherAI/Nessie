import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useTeamCalendarWeek } from '../../facades/team-calendar/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { CalendarEntry } from '../calendar/CalendarEntry'
import { addDays, dayKey, startOfDay, startOfWeek } from '../../components/features/team-calendar/days'
import { entryIsFor, familyPeopleOf, layoutWeek, type WeekEntry } from '../calendar/week'
import { HomeCard, HomeCardLink } from './HomeCard'
import '../calendar/family-calendar.css'

/** How much of tomorrow a grown-up's card shows once today is listed. */
const TOMORROW_ROWS = 3

/**
 * Today: the day's entries from the week the family shares, earliest first,
 * through the Calendar's own read (`useTeamCalendarWeek`, the same week the
 * Calendar opens on, so it paints at once) and its own row. A grown-up sees
 * the whole family's day, then the start of tomorrow, and can add an entry;
 * a child sees what is theirs and what is everyone's. A person who has not
 * connected a calendar is offered it once, where Me connects it.
 */
export const TodayCard = ({ connectsOwn, limit, now, opens = 'week', own }: {
  connectsOwn: boolean
  /** The most rows of today; absent for all of them. */
  limit?: number
  now: Date
  /** What the Calendar shows this reader: the week, or a young child's one day. Home is their only way to it. */
  opens?: 'week' | 'day'
  /** Only what is for the reader and for everyone: a child's day. */
  own: boolean
}) => {
  const { t, i18n } = useTranslation('family-home')
  const { me } = useAuthSession()
  const openRoute = useOpenRoute()
  const today = startOfDay(now)
  const tomorrow = addDays(today, 1)
  // Sunday's tomorrow is next week's Monday: read through it.
  const weekStart = startOfWeek(now)
  const from = weekStart.toISOString()
  const to = addDays(startOfWeek(tomorrow), 7).toISOString()
  const week = useTeamCalendarWeek(me?.context.teamId ?? null, from, to)
  const people = useMemo(() => familyPeopleOf(week.data?.roster.length ? week.data.roster : week.data?.people ?? []),
    [week.data])
  const time = useMemo(() => new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }), [i18n.language])
  const self = week.data?.people.find((person) => person.self)
  const mine = (entry: WeekEntry) => !own || !me || entryIsFor(entry, me.user.id)
  const [todays, tomorrows] = layoutWeek(week.data, [today, tomorrow]).map((day) => day.entries.filter(mine))
  const entries = limit ? (todays ?? []).slice(0, limit) : todays ?? []
  const next = own ? [] : (tomorrows ?? []).slice(0, TOMORROW_ROWS)
  const rows = (list: readonly WeekEntry[]) => (
    <div className="fcal-day-entries fhome-today-entries" role="list">
      {list.map((entry) => <CalendarEntry entry={entry} key={entry.key} people={people} timeFormat={time} />)}
    </div>
  )

  return (
    <HomeCard
      action={<HomeCardLink label={t(opens === 'day' ? 'today.day' : 'today.week')} testId="fhome-today-week"
        to="/family/calendar" />}
      className="fhome-today"
      failed={week.isError && !week.data}
      loading={week.isPending}
      onRetry={() => void week.refetch()}
      testId="fhome-today"
      title={t('today.title')}
    >
      {entries.length === 0
        ? <p className="fhome-quiet" data-testid="fhome-today-empty">{t('today.empty')}</p> : rows(entries)}
      {next.length > 0 ? (
        <>
          <h3 className="fhome-subtitle">{t('today.tomorrow')}</h3>
          {rows(next)}
        </>
      ) : null}
      {own ? null : (
        <button className="fhome-line-button" data-testid="fhome-today-add"
          onClick={() => void openRoute(`/family/calendar?new=${dayKey(today)}`)} type="button">
          {t('today.add')}
        </button>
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
