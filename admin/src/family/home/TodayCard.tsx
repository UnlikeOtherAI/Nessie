import { FamLink } from '@nessie/family-ui'
import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { CalendarEntry } from '../calendar/CalendarEntry'
import { useClashWords } from '../calendar/clash-words'
import { entryIsFor, type WeekEntry } from '../calendar/week'
import { HomeCard, HomeCardLink } from './HomeCard'
import { useFamilyDay } from './useFamilyDay'

/** How much of tomorrow a grown-up's card shows once today is listed. */
const TOMORROW_ROWS = 3
/** The next entry says how long until it starts inside this many minutes. */
const SOON_MINUTES = 60

/**
 * Today: the day's entries, earliest first, as rows of the Calendar. A
 * grown-up sees the whole family's day, then the start of tomorrow, and can
 * add an entry; a child sees what is theirs and what is everyone's. A person
 * who has not connected a calendar is offered it once, where Me connects it.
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
  const { t } = useTranslation('family-home')
  const { me } = useAuthSession()
  const openRoute = useOpenRoute()
  const { people, self, time, today, tomorrow, week } = useFamilyDay(now)
  const clashes = useClashWords({ child: own, people, selfId: me?.user.id ?? null, time })
  const mine = (entry: WeekEntry) => !own || !me || entryIsFor(entry, me.user.id)
  const entries = today.entries.filter(mine).slice(0, limit)
  const next = own ? [] : tomorrow.entries.slice(0, TOMORROW_ROWS)
  const coming = entries.find((entry) => !entry.allDay && entry.kind !== 'item' && entry.start > now)
  const minutes = coming ? Math.ceil((coming.start.getTime() - now.getTime()) / 60_000) : 0
  const rows = (list: readonly WeekEntry[], day: readonly WeekEntry[]) => (
    <ul className="fam-agenda">
      {list.map((entry) => (
        <CalendarEntry clash={clashes.against(entry, day)} entry={entry} key={entry.key} now={now} people={people}
          soon={entry === coming && minutes <= SOON_MINUTES ? t('today.soon', { count: minutes }) : undefined}
          timeFormat={time} />
      ))}
    </ul>
  )

  return (
    <HomeCard
      action={<HomeCardLink label={t(opens === 'day' ? 'today.day' : 'today.week')} testId="fhome-today-week"
        to="/family/calendar" />}
      failed={week.isError && !week.data}
      loading={week.isPending}
      onRetry={() => void week.refetch()}
      testId="fhome-today"
      title={t('today.title')}
    >
      {entries.length === 0
        ? <p className="fam-quiet" data-testid="fhome-today-empty">{t('today.empty')}</p> : rows(entries, today.entries)}
      {next.length > 0 ? (
        <>
          <h3 className="fhome-subtitle">{t('today.tomorrow')}</h3>
          {rows(next, tomorrow.entries)}
        </>
      ) : null}
      {own ? null : (
        <p className="fhome-after">
          <FamLink data-testid="fhome-today-add"
            onClick={() => void openRoute(`/family/calendar?new=${today.key}`)}>
            {t('today.add')}
          </FamLink>
        </p>
      )}
      {connectsOwn && self?.calendar === 'not_connected' ? (
        <p className="fhome-after">
          <FamLink data-testid="fhome-today-connect" onClick={() => void openRoute('/family/me')}>
            {t('today.connect')}
          </FamLink>
        </p>
      ) : null}
    </HomeCard>
  )
}
