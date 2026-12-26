import { useRef } from 'react'
import { FamButton, FamDayStrip, FamRoundButton } from '@nessie/family-ui'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { dayKey, dayOfKey } from '../../components/features/team-calendar/days'
import { dayPeople, type FamilyPerson, type WeekDay } from './week'

/**
 * Moving through the days: the dates shown, which open the device's own month
 * to jump far ahead, arrows for seven days, and "Today" to come back. On a
 * phone the seven days stand below, each with a dot for everybody who has
 * something that day; a press shows that day.
 */
export const WeekStrip = ({
  chosen, days, dayFormat, onChoose, onJump, onMove, onToday, people, rangeLabel, stripFormat, todayKey,
}: {
  /** The day shown; absent where the whole week is. */
  chosen?: string
  days: readonly WeekDay[]
  dayFormat: Intl.DateTimeFormat
  onChoose: (key: string) => void
  onJump: (day: Date) => void
  onMove: (offset: number) => void
  /** Absent while the page shows the seven days from today. */
  onToday?: () => void
  people: ReadonlyMap<string, FamilyPerson>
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
        <span className="fcal-jump">
          <button aria-label={t('jumpFrom', { range: rangeLabel })} className="fam-press fcal-range" data-testid="fcal-range"
            onClick={openPicker} type="button">
            <span aria-live="polite">{rangeLabel}</span>
            <Icon name="chevronDown" size="sm" />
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
        {onToday ? (
          <FamButton data-testid="fcal-back-today" onClick={onToday} size="compact" tone="quiet">{t('today')}</FamButton>
        ) : null}
        <FamRoundButton aria-label={t('earlier')} onClick={() => onMove(-1)}><Icon name="chevronLeft" /></FamRoundButton>
        <FamRoundButton aria-label={t('later')} onClick={() => onMove(1)}><Icon name="chevronRight" /></FamRoundButton>
      </div>
      {chosen ? (
        <FamDayStrip
          chosen={chosen}
          days={days.map((day) => ({
            colours: dayPeople(day).map((person) => people.get(person)?.colour ?? 'family'),
            date: stripFormat.date.format(day.date),
            key: day.key,
            label: dayFormat.format(day.date),
            name: stripFormat.weekday.format(day.date),
            today: day.key === todayKey,
          }))}
          label={t('weekStrip')}
          onChoose={onChoose}
        />
      ) : null}
    </div>
  )
}
