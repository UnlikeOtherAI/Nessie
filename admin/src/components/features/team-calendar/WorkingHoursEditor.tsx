import { useEffect, useRef, useState } from 'react'
import { defaultWorkingHours, WorkingHoursSchema, type WorkingHours } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useOwnAvailability, useSetWorkingHours } from '../../../facades/team-calendar/availability-settings'
import { deviceTimeZone, WeeklyHoursFields } from '../../shared/WeeklyHoursFields'

/**
 * The hours the reader works, shown to their team on the Calendar whatever
 * they show of their calendar. A person who never set any gets Monday to
 * Friday, 09:00 to 17:00 in this device's time zone, saved for them the first
 * time they open the page; every change after that saves as it is made.
 */
export const WorkingHoursEditor = () => {
  const { t } = useTranslation('teamCalendar')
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
  const invalid = draft !== null && !WorkingHoursSchema.safeParse(draft).success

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
