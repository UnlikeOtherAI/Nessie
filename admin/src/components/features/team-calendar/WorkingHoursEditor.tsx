import { useEffect, useRef, useState } from 'react'
import {
  defaultWorkingWeek, workingHoursIn, WorkingWeekSchema, type WorkingHours, type WorkingWeek,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useSetTimeZone, useTimeZone } from '../../../facades/person-settings/time-zone'
import { useOwnAvailability, useSetWorkingHours } from '../../../facades/team-calendar/availability-settings'
import { WeeklyHoursFields } from '../../shared/WeeklyHoursFields'

/**
 * The hours the reader works, shown to their team on the Calendar whatever
 * they show of their calendar. They are in the person's own time zone, the
 * one Settings › Profile shows: choosing a zone here changes that zone
 * (docs/standards/person-settings.md → "Time zone"). A person who never set
 * any hours gets Monday to Friday, 09:00 to 17:00, saved for them the first
 * time they open the page; every change after that saves as it is made.
 */
export const WorkingHoursEditor = () => {
  const { t } = useTranslation('teamCalendar')
  const own = useOwnAvailability()
  const save = useSetWorkingHours()
  const zone = useTimeZone()
  const saveZone = useSetTimeZone()
  const [draft, setDraft] = useState<WorkingWeek | null>(null)
  // This visit gave the person their first hours: said in one line once they are stored.
  const [defaulted, setDefaulted] = useState(false)
  // A refused save is said under the hours; the next one that works clears it.
  const [failed, setFailed] = useState(false)
  const started = useRef(false)

  // First visit: the usual working week, so nobody is asked a question.
  useEffect(() => {
    if (!own.isLoaded || own.hasHours || started.current) return
    started.current = true
    try {
      void save.mutateAsync({ ...defaultWorkingWeek(), timeZone: zone.timeZone })
        .then(() => setDefaulted(true))
        .catch(() => setFailed(true))
    } catch {
      // The team on screen changed under the write: nothing was sent, so the next render tries again.
      started.current = false
    }
  }, [own.hasHours, own.isLoaded, save, zone.timeZone])
  const setForYou = defaulted && own.hasHours

  // A stored row that no longer reads as hours is shown as the usual week, for the person to save over.
  const week = draft ?? own.week ?? (own.isLoaded && own.hasHours ? defaultWorkingWeek() : null)
  if (!week || !zone.isLoaded) return null
  // The zone the hours are in: the person's own, or one an older row still carries when they keep none.
  const hours: WorkingHours = workingHoursIn({ days: week.days,
    ...(own.week?.timeZone ? { timeZone: own.week.timeZone } : {}) }, zone)

  const change = (next: WorkingHours) => {
    // The zone is the person's own time zone, held once: choosing one here is choosing it.
    if (next.timeZone !== hours.timeZone) {
      saveZone.mutate({ timeZone: next.timeZone, followsDevice: false }, {
        onError: () => setFailed(true),
        onSuccess: () => setFailed(false),
      })
      return
    }
    const nextWeek = { days: next.days, timeZone: hours.timeZone }
    setDraft(nextWeek)
    // A half-typed time or an end before its start waits; it is saved once it is hours again.
    const parsed = WorkingWeekSchema.safeParse(nextWeek)
    if (!parsed.success) return
    save.mutate(parsed.data, {
      onError: () => setFailed(true),
      onSuccess: () => {
        setFailed(false)
        setDraft((current) => (current === nextWeek ? null : current))
      },
    })
  }
  const invalid = draft !== null && !WorkingWeekSchema.safeParse(draft).success

  return (
    <div className="tcal-hours" data-working-hours="">
      <h2 className="tcal-yours-title">{t('hours.title')}</h2>
      {setForYou ? <p className="tcal-yours-line" role="status">{t('hours.setForYou')}</p> : null}
      <WeeklyHoursFields
        hours={hours}
        labels={{
          from: (day) => t('hours.from', { day }),
          until: (day) => t('hours.until', { day }),
          off: t('notWorking'),
          zone: t('hours.zone'),
        }}
        onChange={change}
      />
      {invalid ? <p className="tcal-yours-line" role="alert">{t('hours.invalid')}</p> : null}
      {failed ? <p className="tcal-yours-line tcal-error" role="alert">{t('saveFailed')}</p> : null}
    </div>
  )
}
