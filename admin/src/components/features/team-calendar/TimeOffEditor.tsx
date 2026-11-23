import { useMemo, useState, type FormEvent } from 'react'
import { TIME_OFF_MAX_ENTRIES, TimeOffEntrySchema, withTimeOffAdded, type TimeOffEntry } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useOwnAvailability, useSetTimeOff } from '../../../facades/team-calendar/availability-settings'
import { addDays, dayKey, startOfDay } from './days'

/** A local date and time as `<input type="datetime-local">` writes it. */
const localInputValue = (date: Date): string =>
  `${dayKey(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`

const newId = (): string => `off-${crypto.randomUUID().slice(0, 12)}`

/**
 * Time the reader marked themselves away: shown to their team as "Away", with
 * no reason. It is kept in Nessie, so it works without a connected calendar.
 * Adding and removing save at once.
 */
export const TimeOffEditor = ({ now }: { now: Date }) => {
  const { t, i18n } = useTranslation('teamCalendar')
  const own = useOwnAvailability()
  const save = useSetTimeOff()
  // A refused save is said under the list; the next one that works clears it.
  const [failed, setFailed] = useState(false)
  const saved = { onError: () => setFailed(true), onSuccess: () => setFailed(false) }
  const tomorrow = useMemo(() => addDays(startOfDay(now), 1), [now])
  const [start, setStart] = useState(() => localInputValue(tomorrow))
  const [end, setEnd] = useState(() => localInputValue(addDays(tomorrow, 1)))
  const format = useMemo(() => new Intl.DateTimeFormat(i18n.language, {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  }), [i18n.language])

  // What is still ahead; a stretch that has ended is no longer the team's concern.
  const ahead = own.timeOff.filter((entry) => Date.parse(entry.end) > now.getTime())
  // The stretch the two fields name, or null while they name none; its id is given when it is added.
  const stretch = (() => {
    const from = new Date(start)
    const until = new Date(end)
    if (Number.isNaN(from.getTime()) || Number.isNaN(until.getTime())) return null
    const value = { start: from.toISOString(), end: until.toISOString() }
    return TimeOffEntrySchema.safeParse({ id: 'pending', ...value }).success ? value : null
  })()
  const full = own.timeOff.length >= TIME_OFF_MAX_ENTRIES && ahead.length >= TIME_OFF_MAX_ENTRIES

  const add = (event: FormEvent) => {
    event.preventDefault()
    if (!stretch || full) return
    save.mutate(withTimeOffAdded(own.timeOff, { id: newId(), ...stretch }, now), saved)
  }
  const remove = (removed: TimeOffEntry) =>
    save.mutate(own.timeOff.filter((existing) => existing.id !== removed.id), saved)
  const rangeOf = (value: TimeOffEntry) =>
    t('timeRange', { start: format.format(new Date(value.start)), end: format.format(new Date(value.end)) })

  return (
    <div className="tcal-timeoff" data-time-off="">
      <h2 className="tcal-yours-title">{t('timeOff.title')}</h2>
      <p className="tcal-yours-line">{t('timeOff.shown')}</p>
      {ahead.length > 0 ? (
        <ul className="tcal-timeoff-list">
          {ahead.map((value) => (
            <li className="tcal-timeoff-entry" key={value.id}>
              <span>{rangeOf(value)}</span>
              <button
                aria-label={t('timeOff.removeLabel', { range: rangeOf(value) })}
                className="admin-button"
                disabled={save.isPending}
                onClick={() => remove(value)}
                type="button"
              >
                {t('timeOff.remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="tcal-timeoff-form" onSubmit={add}>
        <label className="tcal-timeoff-field">
          <span>{t('timeOff.from')}</span>
          <input className="admin-input" onChange={(event) => setStart(event.target.value)} required type="datetime-local" value={start} />
        </label>
        <label className="tcal-timeoff-field">
          <span>{t('timeOff.until')}</span>
          <input className="admin-input" min={start} onChange={(event) => setEnd(event.target.value)} required type="datetime-local" value={end} />
        </label>
        <button className="admin-button admin-button-primary" disabled={!stretch || full || save.isPending} type="submit">
          {t('timeOff.add')}
        </button>
      </form>
      {!stretch ? <p className="tcal-yours-line" role="alert">{t('timeOff.invalid')}</p> : null}
      {failed ? <p className="tcal-yours-line tcal-error" role="alert">{t('saveFailed')}</p> : null}
    </div>
  )
}
