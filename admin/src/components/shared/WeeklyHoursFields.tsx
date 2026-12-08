import { useMemo } from 'react'
import { WORKING_DAYS, type WorkingDay, type WorkingHours } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '../primitives/Checkbox'
import './weekly-hours-fields.css'

/** The zone this device keeps time in; UTC when the browser cannot say. */
export const deviceTimeZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}

const supportedTimeZones = (current: string): string[] => {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
  return supported.includes(current) ? supported : [current, ...supported]
}

// Monday 5 January 2026 and the six days after it, for the weekday names.
const WEEKDAY_SAMPLES = WORKING_DAYS.map((_, index) => new Date(2026, 0, 5 + index))

export type WeeklyHoursLabels = {
  /** "Monday from", read for the start field. */
  from: (day: string) => string
  /** "Monday until", read for the end field. */
  until: (day: string) => string
  /** What a day with no hours says in place of its times. */
  off: string
  zone: string
}

/**
 * A week of hours in one time zone: a tick per day, a start and an end, and
 * the zone. One editor for every weekly schedule — a person's working hours,
 * a machine's hours — so two schedules cannot be typed two ways. It holds no
 * state and saves nothing: the owner decides when a change is stored.
 */
export const WeeklyHoursFields = ({ disabled = false, hours, labels, onChange }: {
  disabled?: boolean
  hours: WorkingHours
  labels: WeeklyHoursLabels
  onChange: (next: WorkingHours) => void
}) => {
  const { i18n } = useTranslation()
  const weekdayNames = useMemo(() => {
    const format = new Intl.DateTimeFormat(i18n.language, { weekday: 'long' })
    return WEEKDAY_SAMPLES.map((date) => format.format(date))
  }, [i18n.language])
  const zones = useMemo(() => supportedTimeZones(hours.timeZone), [hours.timeZone])
  const setDay = (day: WorkingDay, value: WorkingHours['days'][WorkingDay]) =>
    onChange({ ...hours, days: { ...hours.days, [day]: value } })
  return (
    <>
      <ul className="weekly-hours-days">
        {WORKING_DAYS.map((day, index) => {
          const value = hours.days[day]
          const name = weekdayNames[index]!
          return (
            <li className="weekly-hours-day" data-day={day} key={day}>
              <Checkbox
                checked={value !== null}
                disabled={disabled}
                label={name}
                onChange={(checked) => setDay(day, checked ? { start: '09:00', end: '17:00' } : null)}
              />
              {value ? (
                <span className="weekly-hours-times">
                  <input
                    aria-label={labels.from(name)}
                    className="admin-input weekly-hours-time"
                    disabled={disabled}
                    onChange={(event) => setDay(day, { ...value, start: event.target.value })}
                    type="time"
                    value={value.start}
                  />
                  <span aria-hidden="true">–</span>
                  <input
                    aria-label={labels.until(name)}
                    className="admin-input weekly-hours-time"
                    disabled={disabled}
                    onChange={(event) => setDay(day, { ...value, end: event.target.value })}
                    type="time"
                    value={value.end}
                  />
                </span>
              ) : <span className="weekly-hours-off">{labels.off}</span>}
            </li>
          )
        })}
      </ul>
      <label className="weekly-hours-zone">
        <span>{labels.zone}</span>
        <select
          className="admin-input"
          disabled={disabled}
          onChange={(event) => onChange({ ...hours, timeZone: event.target.value })}
          value={hours.timeZone}
        >
          {zones.map((zone) => <option key={zone} value={zone}>{zone.replace(/_/gu, ' ')}</option>)}
        </select>
      </label>
    </>
  )
}
