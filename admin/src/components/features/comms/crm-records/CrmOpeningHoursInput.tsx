import { CLIENT_WEEKDAYS, emptyClientOpeningHours, type ClientOpeningHours, type ClientHoursDay } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'

const clock = (minute: number) => minute < 0 ? ''
  : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
const minutes = (text: string) => { const [hours, mins] = text.split(':').map(Number); return hours! * 60 + mins! }

/** The typed schedule stays readable when the viewer cannot edit its field. */
export const CrmOpeningHoursValue = ({ value }: { value: ClientOpeningHours }) => {
  const { i18n, t } = useTranslation('commsCrm')
  const dayText = (day: ClientHoursDay) => day.state !== 'intervals' ? t(`profiles.hours.${day.state}`)
    : day.intervals.map((interval) => `${clock(interval.start)}–${clock(interval.end === 1440 ? 0 : interval.end)}`
      + (interval.endDayOffset || interval.end === 1440 ? ` (${t('profiles.hours.nextDay')})` : '')).join(', ')
  const dateText = (date: string) => new Intl.DateTimeFormat(i18n.language, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`))
  return <dl className="grid gap-2 text-sm">
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
      <dt className="text-[color:var(--tx2)]">{t('profiles.hours.timeZone')}</dt>
      <dd className="break-words">{value.timeZone}</dd>
    </div>
    {CLIENT_WEEKDAYS.map((day) => <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3" key={day}>
      <dt className="text-[color:var(--tx2)]">{t(`profiles.hours.days.${day}`)}</dt>
      <dd>{dayText(value.weekly[day])}</dd>
    </div>)}
    {value.exceptions.map((exception) => <div
      className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3 border-t border-[color:var(--sep)] pt-2"
      key={exception.date}>
      <dt className="text-[color:var(--tx2)]"><time dateTime={exception.date}>{dateText(exception.date)}</time></dt>
      <dd>{dayText(exception.hours)}</dd>
    </div>)}
  </dl>
}

const DayInput = ({ value, onChange, disabled }: {
  value: ClientHoursDay; onChange: (next: ClientHoursDay) => void; disabled?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  return <div className="grid gap-2">
    <Select disabled={disabled} value={value.state} onChange={(event) => {
      const state = event.target.value as ClientHoursDay['state']
      onChange({ state, intervals: state === 'intervals' ? [{ start: 540, end: 1020, endDayOffset: 0 }] : [] })
    }}>
      {['unknown', 'closed', 'all_day', 'intervals'].map((state) =>
        <option key={state} value={state}>{t(`profiles.hours.${state}`)}</option>)}
    </Select>
    {value.state === 'intervals' ? <>
      {value.intervals.map((interval, index) => <div className="grid gap-2 rounded border border-[color:var(--sep)] p-2"
        key={index}>
        <div className="grid grid-cols-2 gap-2">
          <FormField label={t('profiles.hours.start')}><Input disabled={disabled} type="time"
            value={clock(interval.start)} required onChange={(event) => onChange({ ...value,
              intervals: value.intervals.map((item, position) => position === index ? { ...item,
                start: event.target.value ? minutes(event.target.value) : -1 } : item) })} /></FormField>
          <FormField label={t('profiles.hours.end')}><Input disabled={disabled} type="time"
            value={interval.end === 1440 ? '00:00' : clock(interval.end)} required
            onChange={(event) => onChange({ ...value, intervals: value.intervals.map((item, position) =>
              position === index ? { ...item, end: event.target.value ? minutes(event.target.value) : -1 } : item) })}
          />
          </FormField>
        </div>
        <FormField label={t('profiles.hours.endDay')}><Select disabled={disabled}
          value={String(interval.endDayOffset || (interval.end === 1440 ? 1 : 0))}
          onChange={(event) => onChange({ ...value, intervals: value.intervals.map((item, position) =>
            position === index ? { ...item, end: item.end === 1440 ? 0 : item.end,
              endDayOffset: Number(event.target.value) as 0 | 1 } : item) })}>
          <option value="0">{t('profiles.hours.sameDay')}</option>
          <option value="1">{t('profiles.hours.nextDay')}</option>
        </Select></FormField>
        <button className="admin-button admin-button-secondary justify-self-start" disabled={disabled}
          onClick={() => onChange({ ...value, intervals: value.intervals.filter((_, position) => position !== index) })}
          type="button">{t('fields.remove')}</button>
      </div>)}
      <button className="admin-button admin-button-secondary justify-self-start"
        disabled={disabled || value.intervals.length >= 8} onClick={() => onChange({ ...value,
          intervals: [...value.intervals, { start: 540, end: 1020, endDayOffset: 0 }] })}
        type="button">{t('profiles.hours.addInterval')}</button>
    </> : null}
  </div>
}
export const CrmOpeningHoursInput = ({ value, onChange, disabled = false }: {
  value: ClientOpeningHours | null; onChange: (value: unknown) => void; disabled?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const current = value ?? emptyClientOpeningHours('')
  return <div className="grid gap-4">
    <FormField help={t('profiles.hours.zoneHelp')} label={t('profiles.hours.timeZone')} required>
      <Input disabled={disabled} maxLength={100} placeholder="Europe/London" required value={current.timeZone}
        onChange={(event) => onChange({ ...current, timeZone: event.target.value })} />
    </FormField>
    <div className="grid gap-3 sm:grid-cols-2">
      {CLIENT_WEEKDAYS.map((day) => <FormField key={day} label={t(`profiles.hours.days.${day}`)}>
        <DayInput disabled={disabled} value={current.weekly[day]} onChange={(next) => onChange({ ...current,
          weekly: { ...current.weekly, [day]: next } })} />
      </FormField>)}
    </div>
    <p className="text-sm text-[color:var(--tx2)]">{t('profiles.hours.exceptionHelp')}</p>
    {current.exceptions.map((exception, index) => <div className="grid gap-3 border-t border-[color:var(--sep)] pt-3"
      key={index}>
      <FormField label={t('profiles.hours.exceptionDate')} required><Input disabled={disabled} type="date"
        required value={exception.date} onChange={(event) => onChange({ ...current, exceptions:
          current.exceptions.map((item, position) => position === index
            ? { ...item, date: event.target.value } : item) })}
        />
      </FormField>
      <DayInput disabled={disabled} value={exception.hours} onChange={(next) => onChange({ ...current,
        exceptions: current.exceptions.map((item, position) => position === index ? { ...item, hours: next } : item) })}
      />
      <button className="admin-button admin-button-secondary justify-self-start" disabled={disabled}
        onClick={() => onChange({ ...current,
          exceptions: current.exceptions.filter((_, position) => position !== index) })}
        type="button">{t('profiles.hours.removeException')}</button>
    </div>)}
    <button className="admin-button admin-button-secondary justify-self-start"
      disabled={disabled || current.exceptions.length >= 366} onClick={() => onChange({ ...current,
        exceptions: [...current.exceptions, { date: '', hours: { state: 'closed', intervals: [] } }] })}
      type="button">{t('profiles.hours.addException')}</button>
  </div>
}
