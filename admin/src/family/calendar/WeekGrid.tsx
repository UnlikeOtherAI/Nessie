import { useTranslation } from 'react-i18next'

import { CalendarEntry, type EntryPerson } from './CalendarEntry'
import type { WeekDay } from './week'

/** At 1280 px: seven columns, today marked, each day's clashes counted in its heading. */
export const WeekGrid = ({ days, people, todayKey, dayFormat, timeFormat }: {
  days: WeekDay[]
  people: Map<string, EntryPerson>
  todayKey: string
  dayFormat: Intl.DateTimeFormat
  timeFormat: Intl.DateTimeFormat
}) => {
  const { t } = useTranslation('family-calendar')
  return (
    <div className="fcal-week">
      {days.map((day) => (
        <section aria-label={dayFormat.format(day.date)} className="fcal-day" data-today={day.key === todayKey ? '' : undefined} key={day.key}>
          <header className="fcal-day-head">
            <span className="fcal-day-name">{dayFormat.format(day.date)}</span>
            {day.key === todayKey ? <span className="fcal-today-tag">{t('today')}</span> : null}
            {day.clashes > 0 ? <span className="fcal-day-clashes">{t('clashCount', { count: day.clashes })}</span> : null}
          </header>
          {day.entries.length === 0 ? <p className="fcal-day-empty">{t('nothingOn')}</p> : (
            <div className="fcal-day-entries" role="list">
              {day.entries.map((entry) => (
                <CalendarEntry
                  entry={entry}
                  key={entry.key}
                  person={entry.userId ? people.get(entry.userId) ?? null : null}
                  timeFormat={timeFormat}
                />
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
