import { useTranslation } from 'react-i18next'

import { CalendarEntry, type EntryPerson } from './CalendarEntry'
import type { WeekDay } from './week'

/** At 390 px: the week as a strip of seven days, then the chosen day's entries. */
export const DayView = ({ days, selectedKey, onSelect, people, todayKey, stripFormat, dayFormat, timeFormat }: {
  days: WeekDay[]
  selectedKey: string
  onSelect: (key: string) => void
  people: Map<string, EntryPerson>
  todayKey: string
  stripFormat: { weekday: Intl.DateTimeFormat; date: Intl.DateTimeFormat }
  dayFormat: Intl.DateTimeFormat
  timeFormat: Intl.DateTimeFormat
}) => {
  const { t } = useTranslation('family-calendar')
  const day = days.find((candidate) => candidate.key === selectedKey) ?? days[0]!
  return (
    <div className="fcal-phone">
      <div aria-label={t('weekStrip')} className="fcal-strip" role="radiogroup">
        {days.map((candidate) => (
          <button
            aria-checked={candidate.key === day.key}
            aria-label={dayFormat.format(candidate.date)}
            className="fcal-strip-day"
            data-today={candidate.key === todayKey ? '' : undefined}
            key={candidate.key}
            onClick={() => onSelect(candidate.key)}
            role="radio"
            type="button"
          >
            <span className="fcal-strip-weekday">{stripFormat.weekday.format(candidate.date)}</span>
            <span className="fcal-strip-date">{stripFormat.date.format(candidate.date)}</span>
            <span aria-hidden="true" className="fcal-strip-dots">
              {candidate.entries.slice(0, 3).map((entry) => (
                <span className="fcal-strip-dot" data-person-colour={entry.userId ? people.get(entry.userId)?.colour ?? 'family' : 'family'} key={entry.key} />
              ))}
            </span>
          </button>
        ))}
      </div>
      <section aria-label={dayFormat.format(day.date)} className="fcal-day" data-today={day.key === todayKey ? '' : undefined}>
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
    </div>
  )
}
