import { useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type {
  UserStatusRecord,
  UserStatusScheduleKind,
  UserStatusScheduleRecord,
} from '../../../lib/api-client'
import type {
  useCreateStatusSchedule,
  useDeleteStatusSchedule,
} from '../../../facades/statuses/hooks'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { EmptyState } from '../../../components/shared/EmptyState'
import { FormError } from '../../../components/shared/FormActions'
import { Row, RowList } from '../../../components/shared/RowList'
import { FieldLabel } from '../../../components/primitives/FieldLabel'
import { FormField } from '../../../components/shared/FormField'
import { Input } from '../../../components/shared/FormControls'
import { renderFieldError } from '../../../components/shared/FormFieldError'
import {
  dayLabels,
  describeSchedule,
  groupStatusSchedules,
  scheduleGroupKey,
  toIsoFromLocal,
} from './status-presentation'

type Props = {
  createSchedule: ReturnType<typeof useCreateStatusSchedule>
  deleteSchedule: ReturnType<typeof useDeleteStatusSchedule>
  selectedStatus: UserStatusRecord
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]
const FALLBACK_TIME_ZONES = ['Europe/Prague', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'Asia/Tokyo', 'UTC']
type SupportedValuesIntl = typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }
const getTimeZoneOptions = (selected: string) => {
  const values = (Intl as SupportedValuesIntl).supportedValuesOf?.('timeZone') ?? FALLBACK_TIME_ZONES
  return [...new Set([selected, ...values].filter(Boolean))].sort((a, b) => a.localeCompare(b))
}
export const StatusScheduleForm = ({ createSchedule, deleteSchedule, selectedStatus }: Props) => {
  const { t, i18n } = useTranslation('settings')
  const [editorOpen, setEditorOpen] = useState(false)
  const [scheduleKind, setScheduleKind] = useState<UserStatusScheduleKind>('weekly')
  const [scheduleLabel, setScheduleLabel] = useState('')
  const [startsAt, setStartsAt] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [startTime, setStartTime] = useState('12:00')
  const [endTime, setEndTime] = useState('13:00')
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [scheduleError, setScheduleError] = useState<string>()
  const [dateErrors, setDateErrors] = useState<{ endsAt?: string; startsAt?: string }>({})
  const [daysError, setDaysError] = useState<string>()
  const [deletingGroupKey, setDeletingGroupKey] = useState<string>()
  const [deleteError, setDeleteError] = useState<string>()
  const labels = dayLabels(i18n.resolvedLanguage)
  const timeZoneOptions = useMemo(() => getTimeZoneOptions(timezone), [timezone])

  const groups = useMemo(
    () => groupStatusSchedules(selectedStatus.schedules),
    [selectedStatus.schedules],
  )

  const closeEditor = () => {
    setEditorOpen(false)
    setScheduleError(undefined)
    setDateErrors({})
    setDaysError(undefined)
    setScheduleKind('weekly')
    setScheduleLabel('')
    setStartsAt('')
    setEndsAt('')
    setDays([1, 2, 3, 4, 5])
    setStartTime('12:00')
    setEndTime('13:00')
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setScheduleError(undefined)
    setDaysError(undefined)
    if (scheduleKind === 'date_range') {
      const errors = {
        ...(!startsAt ? { startsAt: t('statuses.dateRequired') } : {}),
        ...(!endsAt ? { endsAt: t('statuses.dateRequired') } : {}),
      }
      setDateErrors(errors)
      if (Object.keys(errors).length > 0) return
    }
    if (scheduleKind === 'weekly' && days.length === 0) {
      setDaysError(t('statuses.chooseDays'))
      return
    }

    const inputs = scheduleKind === 'date_range'
      ? [{
          endsAt: toIsoFromLocal(endsAt),
          kind: scheduleKind,
          label: scheduleLabel.trim() || null,
          startsAt: toIsoFromLocal(startsAt),
          statusId: selectedStatus.id,
        }]
      : days.map((dayOfWeek) => ({
          dayOfWeek,
          endTime,
          kind: scheduleKind,
          label: scheduleLabel.trim() || null,
          startTime,
          statusId: selectedStatus.id,
          timezone,
        }))

    let created = 0
    try {
      for (const input of inputs) {
        await createSchedule.mutateAsync(input)
        created += 1
      }
      closeEditor()
    } catch (error) {
      const message = toFormErrors(error).formError ?? t('statuses.addScheduleFailed')
      setScheduleError(created > 0
        ? t('statuses.partialScheduleFailure', { created, total: inputs.length, error: message })
        : message)
    }
  }

  const removeGroup = async (group: UserStatusScheduleRecord[]) => {
    const first = group[0]
    if (!first) return
    const key = scheduleGroupKey(first)
    setDeletingGroupKey(key)
    setDeleteError(undefined)
    try {
      for (const schedule of group) {
        await deleteSchedule.mutateAsync({ scheduleId: schedule.id, statusId: selectedStatus.id })
      }
    } catch (error) {
      setDeleteError(toFormErrors(error).formError ?? t('statuses.removeScheduleFailed'))
    } finally {
      setDeletingGroupKey(undefined)
    }
  }

  return (
    <section className="grid gap-3">
      <div>
        <h2 className="text-lg font-semibold text-[color:var(--tx)]">{t('statuses.schedules')}</h2>
        <p className="mt-1 text-sm text-[color:var(--tx2)]">{t('statuses.planDescription')}</p>
      </div>

      {groups.length > 0 ? (
        <RowList label={t('statuses.schedules')}>
          {groups.map((group) => {
            const first = group[0]
            if (!first) return null
            const groupKey = scheduleGroupKey(first)
            const dayOrder = group
              .map((schedule) => schedule.dayOfWeek ?? 0)
              .sort((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b))
            const daysText = first.kind === 'weekly'
              ? dayOrder.map((day) => (labels[day] ?? '').slice(0, 2)).join(', ')
              : ''
            const isDeleting = deletingGroupKey === groupKey
            return (
              <Row
                key={groupKey}
                title={first.label || (first.kind === 'weekly'
                  ? t('statuses.weekly')
                  : t('statuses.dateRangeType'))}
                subtitle={first.kind === 'weekly'
                  ? `${daysText} · ${first.startTime}–${first.endTime} · ${first.timezone}`
                  : describeSchedule(first, i18n.resolvedLanguage)}
                trailing={<button
                  aria-label={t('statuses.removePlan')}
                  className="admin-button admin-button-secondary admin-button-compact"
                  disabled={deleteSchedule.isPending}
                  onClick={() => void removeGroup(group)}
                  type="button"
                >
                  {isDeleting ? t('common.saving') : t('common.remove')}
                </button>}
              />
            )
          })}
        </RowList>
      ) : (
        <EmptyState>{t('statuses.noSchedules')}</EmptyState>
      )}

      <FormError>{deleteError}</FormError>

      {editorOpen ? (
        <form
          className="admin-form-surface grid gap-4 p-4 md:p-5"
          noValidate
          onSubmit={submit}
        >
          <div className="grid gap-3 md:grid-cols-[minmax(0,0.65fr)_minmax(0,1.35fr)]">
            <FieldLabel className="grid gap-1.5" htmlFor="status-schedule-type">
              {t('statuses.type')}
              <select
                className="admin-input"
                id="status-schedule-type"
                onChange={(event) => setScheduleKind(event.target.value as UserStatusScheduleKind)}
                value={scheduleKind}
              >
                <option value="weekly">{t('statuses.weekly')}</option>
                <option value="date_range">{t('statuses.dateRangeType')}</option>
              </select>
            </FieldLabel>
            <FieldLabel className="grid gap-1.5" htmlFor="status-schedule-label">
              {t('statuses.optionalLabel')}
              <input
                className="admin-input"
                id="status-schedule-label"
                onChange={(event) => setScheduleLabel(event.target.value)}
                placeholder={t('statuses.scheduleLabelPlaceholder')}
                value={scheduleLabel}
              />
            </FieldLabel>
          </div>

          {scheduleKind === 'weekly' ? (
            <>
              <div
                aria-describedby={daysError ? 'status-schedule-days-error' : undefined}
                aria-invalid={Boolean(daysError)}
                aria-label={t('statuses.day')}
                className="flex flex-wrap gap-2"
                id="status-schedule-days"
                role="group"
              >
                {WEEKDAYS.map((day) => (
                  <button
                    aria-pressed={days.includes(day)}
                    className={`settings-choice-button ${days.includes(day) ? 'is-selected' : ''}`}
                    key={day}
                    onClick={() => {
                      setDaysError(undefined)
                      setDays((current) => current.includes(day)
                        ? current.filter((value) => value !== day)
                        : [...current, day])
                    }}
                    type="button"
                  >
                    {(labels[day] ?? '').slice(0, 2)}
                  </button>
                ))}
              </div>
              {renderFieldError('status-schedule-days', daysError)}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_1fr_1.1fr] lg:items-end">
                <FieldLabel className="grid gap-1.5" htmlFor="status-schedule-start-time">
                  {t('statuses.startTime')}
                  <input className="admin-input" id="status-schedule-start-time" onChange={(event) => setStartTime(event.target.value)} type="time" value={startTime} />
                </FieldLabel>
                <span className="hidden pb-3 text-[color:var(--tx3)] lg:block">—</span>
                <FieldLabel className="grid gap-1.5" htmlFor="status-schedule-end-time">
                  {t('statuses.endTime')}
                  <input className="admin-input" id="status-schedule-end-time" onChange={(event) => setEndTime(event.target.value)} type="time" value={endTime} />
                </FieldLabel>
                <FieldLabel className="grid gap-1.5" htmlFor="status-schedule-timezone">
                  {t('statuses.timezone')}
                  <input
                    className="admin-input"
                    id="status-schedule-timezone"
                    list="status-time-zone-options"
                    onChange={(event) => setTimezone(event.target.value)}
                    value={timezone}
                  />
                  <datalist id="status-time-zone-options">
                    {timeZoneOptions.map((timeZone) => <option key={timeZone} value={timeZone} />)}
                  </datalist>
                </FieldLabel>
              </div>
            </>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField error={dateErrors.startsAt} label={t('statuses.starts')} required>
                <Input onChange={(event) => {
                  setStartsAt(event.target.value)
                  setDateErrors((current) => ({ ...current, startsAt: undefined }))
                }} type="datetime-local" value={startsAt} />
              </FormField>
              <FormField error={dateErrors.endsAt} label={t('statuses.ends')} required>
                <Input onChange={(event) => {
                  setEndsAt(event.target.value)
                  setDateErrors((current) => ({ ...current, endsAt: undefined }))
                }} type="datetime-local" value={endsAt} />
              </FormField>
            </div>
          )}

          <FormError>{scheduleError}</FormError>
          <div className="flex justify-end gap-2">
            <button className="admin-button admin-button-secondary" onClick={closeEditor} type="button">
              {t('common.cancel')}
            </button>
            <button className="admin-button admin-button-primary" disabled={createSchedule.isPending} type="submit">
              {t('statuses.addSchedule')}
            </button>
          </div>
        </form>
      ) : (
        <div>
          <button className="admin-button admin-button-secondary" onClick={() => setEditorOpen(true)} type="button">
            <FontAwesomeIcon aria-hidden icon={faPlus} />{t('statuses.addSchedule')}
          </button>
        </div>
      )}
    </section>
  )
}
