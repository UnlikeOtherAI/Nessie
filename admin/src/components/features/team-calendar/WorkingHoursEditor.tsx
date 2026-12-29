import { useState } from 'react'
import { defaultWorkingWeek, WorkingWeekSchema, type WorkingHours, type WorkingWeek } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useSetTimeZone, useTimeZone } from '../../../facades/person-settings/time-zone'
import { useOwnAvailability, useSetWorkingHours, type FirstHours } from '../../../facades/team-calendar/availability-settings'
import { Button } from '../../primitives/Button'
import { WeeklyHoursFields } from '../../shared/WeeklyHoursFields'

/**
 * The hours the reader works, shown to their team on the Calendar whatever
 * they show of their calendar. They are in the person's own time zone, the
 * one Settings › Profile shows: choosing a zone here changes that zone
 * (docs/standards/person-settings.md → "Time zone"). A person who never set
 * any hours was given Monday to Friday, 09:00 to 17:00, when they opened the
 * calendar (`first`); every change after that saves as it is made.
 */
export const WorkingHoursEditor = ({ first }: { first: FirstHours }) => {
  const { t } = useTranslation('teamCalendar')
  const { t: common } = useTranslation('common')
  const own = useOwnAvailability()
  const save = useSetWorkingHours()
  const zone = useTimeZone()
  const saveZone = useSetTimeZone()
  const [draft, setDraft] = useState<WorkingWeek | null>(null)
  const refused = first === 'refused' && !own.hasHours

  // The usual week, for the person to save over: a stored row no longer reads as hours, or none could be stored.
  const week = draft ?? own.week ?? (own.isLoaded && (own.hasHours || refused) ? defaultWorkingWeek() : null)
  if (!week || !zone.isLoaded) return null
  const hours: WorkingHours = { timeZone: zone.timeZone, days: week.days }

  const change = (next: WorkingHours) => {
    // The zone is the person's own time zone, held once: choosing one here is choosing it.
    if (next.timeZone !== hours.timeZone) {
      saveZone.mutate({ timeZone: next.timeZone, followsDevice: false })
      return
    }
    const nextWeek = { days: next.days }
    setDraft(nextWeek)
    // A half-typed time or an end before its start waits; it is saved once it is hours again.
    const parsed = WorkingWeekSchema.safeParse(nextWeek)
    if (!parsed.success) return
    save.mutate(parsed.data, {
      onSuccess: () => setDraft((current) => (current === nextWeek ? null : current)),
    })
  }
  const invalid = draft !== null && !WorkingWeekSchema.safeParse(draft).success

  return (
    <div className="tcal-hours" data-working-hours="">
      <h2 className="tcal-yours-title">{t('hours.title')}</h2>
      {first === 'given' && own.hasHours ? <p className="tcal-yours-line" role="status">{t('hours.setForYou')}</p> : null}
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
      {refused || save.isError ? (
        <p className="tcal-yours-line tcal-error" role="alert">
          <strong>{t('hours.title')}</strong> — {t('saveFailed')}{' '}
          <Button disabled={invalid || save.isPending} onClick={() => change(hours)}>{common('retry')}</Button>
        </p>
      ) : null}
      {saveZone.isError ? (
        <p className="tcal-yours-line tcal-error" role="alert">
          <strong>{t('hours.zone')}</strong> — {t('saveFailed')}
        </p>
      ) : null}
    </div>
  )
}
