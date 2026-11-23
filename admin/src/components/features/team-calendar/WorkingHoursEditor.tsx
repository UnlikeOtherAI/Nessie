import { useEffect, useMemo, useRef, useState } from 'react'
import { defaultWorkingHours, WORKING_DAYS, WorkingHoursSchema, type WorkingDay, type WorkingHours } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useOwnAvailability, useSetWorkingHours } from '../../../facades/team-calendar/availability-settings'
import { Checkbox } from '../../primitives/Checkbox'

/** The zone this device keeps time in; UTC when the browser cannot say. */
const deviceTimeZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}

const supportedTimeZones = (current: string): string[] => {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
  return supported.includes(current) ? supported : [current, ...supported]
}

// Monday 5 January 2026 and the six days after it, for the weekday names.
const WEEKDAY_SAMPLES = WORKING_DAYS.map((_, index) => new Date(2026, 0, 5 + index))

/**
 * The hours the reader works, shown to their team on the Calendar whatever
 * they show of their calendar. A person who never set any gets Monday to
 * Friday, 09:00 to 17:00 in this device's time zone, saved for them the first
 * time they open the page; every change after that saves as it is made.
 */
export const WorkingHoursEditor = () => {
  const { t, i18n } = useTranslation('teamCalendar')
  const own = useOwnAvailability()
  const save = useSetWorkingHours()
  const [draft, setDraft] = useState<WorkingHours | null>(null)
  // This visit gave the person their first hours: said in one line once they are stored.
  const [defaulted, setDefaulted] = useState(false)
  // A refused save is said under the hours; the next one that works clears it.
  const [failed, setFailed] = useState(false)
  const started = useRef(false)

  // First visit: the usual working week in this device's zone, so nobody is asked a question.
  useEffect(() => {
    if (!own.isLoaded || own.hasHours || started.current) return
    started.current = true
    try {
      void save.mutateAsync(defaultWorkingHours(deviceTimeZone()))
        .then(() => setDefaulted(true))
        .catch(() => setFailed(true))
    } catch {
      // The team on screen changed under the write: nothing was sent, so the next render tries again.
      started.current = false
    }
  }, [own.hasHours, own.isLoaded, save])
  const setForYou = defaulted && own.hasHours

  // A stored row that no longer reads as hours is shown as the usual week, for the person to save over.
  const hours = draft ?? own.hours ?? (own.isLoaded && own.hasHours ? defaultWorkingHours(deviceTimeZone()) : null)
  const weekdayNames = useMemo(() => {
    const format = new Intl.DateTimeFormat(i18n.language, { weekday: 'long' })
    return WEEKDAY_SAMPLES.map((date) => format.format(date))
  }, [i18n.language])
  const zones = useMemo(() => supportedTimeZones(hours?.timeZone ?? deviceTimeZone()), [hours?.timeZone])

  if (!hours) return null

  const change = (next: WorkingHours) => {
    setDraft(next)
    // A half-typed time or an end before its start waits; it is saved once it is hours again.
    if (!WorkingHoursSchema.safeParse(next).success) return
    save.mutate(next, {
      onError: () => setFailed(true),
      onSuccess: () => {
        setFailed(false)
        setDraft((current) => (current === next ? null : current))
      },
    })
  }
  const setDay = (day: WorkingDay, value: WorkingHours['days'][WorkingDay]) =>
    change({ ...hours, days: { ...hours.days, [day]: value } })
  const invalid = draft !== null && !WorkingHoursSchema.safeParse(draft).success

  return (
    <div className="tcal-hours" data-working-hours="">
      <h2 className="tcal-yours-title">{t('hours.title')}</h2>
      {setForYou ? <p className="tcal-yours-line" role="status">{t('hours.setForYou')}</p> : null}
      <ul className="tcal-hours-days">
        {WORKING_DAYS.map((day, index) => {
          const value = hours.days[day]
          const name = weekdayNames[index]!
          return (
            <li className="tcal-hours-day" data-day={day} key={day}>
              <Checkbox
                checked={value !== null}
                label={name}
                onChange={(checked) => setDay(day, checked ? { start: '09:00', end: '17:00' } : null)}
              />
              {value ? (
                <span className="tcal-hours-times">
                  <input
                    aria-label={t('hours.from', { day: name })}
                    className="admin-input tcal-hours-time"
                    onChange={(event) => setDay(day, { ...value, start: event.target.value })}
                    type="time"
                    value={value.start}
                  />
                  <span aria-hidden="true">–</span>
                  <input
                    aria-label={t('hours.until', { day: name })}
                    className="admin-input tcal-hours-time"
                    onChange={(event) => setDay(day, { ...value, end: event.target.value })}
                    type="time"
                    value={value.end}
                  />
                </span>
              ) : <span className="tcal-hours-off">{t('notWorking')}</span>}
            </li>
          )
        })}
      </ul>
      <label className="tcal-hours-zone">
        <span>{t('hours.zone')}</span>
        <select
          className="admin-input"
          onChange={(event) => change({ ...hours, timeZone: event.target.value })}
          value={hours.timeZone}
        >
          {zones.map((zone) => <option key={zone} value={zone}>{zone.replace(/_/gu, ' ')}</option>)}
        </select>
      </label>
      {invalid ? <p className="tcal-yours-line" role="alert">{t('hours.invalid')}</p> : null}
      {failed ? <p className="tcal-yours-line tcal-error" role="alert">{t('saveFailed')}</p> : null}
    </div>
  )
}
