import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { dayKey, dayOfKey } from '../../components/features/team-calendar/days'
import { FamilyButton } from '../shell'
import type { EntryPerson } from './CalendarEntry'
import { dayPeople, STRIP_DOTS, type WeekDay } from './week'

/**
 * The seven days on the page, each with a dot for every person who has
 * something that day (four at most, then "+"). A day jumps to its place in the
 * list. The arrows move seven days and "Today" comes back. The dates between
 * the arrows open the device's own month, only to jump far ahead.
 */
export const WeekStrip = ({
  days, dayFormat, onJump, onMove, onSelect, onToday, people, rangeLabel, stripFormat, todayKey,
}: {
  days: readonly WeekDay[]
  dayFormat: Intl.DateTimeFormat
  onJump: (day: Date) => void
  onMove: (offset: number) => void
  onSelect: (key: string) => void
  /** Absent while the page shows the seven days from today. */
  onToday?: () => void
  people: ReadonlyMap<string, EntryPerson>
  rangeLabel: string
  stripFormat: { weekday: Intl.DateTimeFormat; date: Intl.DateTimeFormat }
  todayKey: string
}) => {
  const { t } = useTranslation('family-calendar')
  const picker = useRef<HTMLInputElement>(null)
  const first = days[0]
  const openPicker = () => {
    const input = picker.current
    if (!input) return
    if (typeof input.showPicker === 'function') input.showPicker()
    else input.focus()
  }
  return (
    <div className="fcal-top">
      <div className="fcal-toolbar">
        <FamilyButton aria-label={t('earlier')} className="fcal-arrow" onClick={() => onMove(-1)} tone="quiet">
          <Icon name="chevronLeft" />
        </FamilyButton>
        <span className="fcal-jump">
          <button aria-label={t('jumpFrom', { range: rangeLabel })} className="fcal-range" data-testid="fcal-range"
            onClick={openPicker} type="button">
            <span aria-live="polite">{rangeLabel}</span>
            <Icon name="calendar" />
          </button>
          <input
            aria-label={t('jump')}
            className="fcal-jump-input"
            data-testid="fcal-jump"
            onChange={(event) => { const day = dayOfKey(event.target.value); if (day) onJump(day) }}
            ref={picker}
            tabIndex={-1}
            type="date"
            value={first ? dayKey(first.date) : ''}
          />
        </span>
        <FamilyButton aria-label={t('later')} className="fcal-arrow" onClick={() => onMove(1)} tone="quiet">
          <Icon name="chevronRight" />
        </FamilyButton>
        {onToday ? (
          <FamilyButton className="fcal-today-button" data-testid="fcal-back-today" onClick={onToday} tone="quiet">
            {t('today')}
          </FamilyButton>
        ) : null}
      </div>
      <div aria-label={t('weekStrip')} className="fcal-strip" role="group">
        {days.map((day) => {
          const dots = dayPeople(day)
          return (
            <button
              aria-label={dayFormat.format(day.date)}
              className="fcal-strip-day"
              data-testid="fcal-strip-day"
              data-today={day.key === todayKey ? '' : undefined}
              key={day.key}
              onClick={() => onSelect(day.key)}
              type="button"
            >
              <span className="fcal-strip-weekday">{stripFormat.weekday.format(day.date)}</span>
              <span className="fcal-strip-date">{stripFormat.date.format(day.date)}</span>
              <span aria-hidden="true" className="fcal-strip-dots">
                {dots.slice(0, STRIP_DOTS).map((person) => (
                  <span className="fcal-strip-dot" data-person-colour={people.get(person)?.colour ?? 'family'} key={person} />
                ))}
                {dots.length > STRIP_DOTS ? <span className="fcal-strip-more">+</span> : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
