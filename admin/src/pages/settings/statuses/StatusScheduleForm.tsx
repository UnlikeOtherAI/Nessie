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
    if (scheduleKind === 'weekly' && days.length === 0) {
      setScheduleError(t('statuses.chooseDays'))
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
    <section className="grid max-w-3xl gap-3">
      <div>
        <h2 className="text-lg font-semibold text-[color:var(--tx)]">{t('statuses.schedules')}</h2>
        <p className="mt-1 text-sm text-[color:var(--tx2)]">{t('statuses.planDescription')}</p>
      </div>

      {groups.length > 0 ? (
        <div className="grid gap-2">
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
              <div
                className="flex items-center justify-between gap-3 rounded-xl bg-[color:var(--overlay-weak)] px-4 py-3"
                key={groupKey}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-[color:var(--tx)]">
                    {first.label || (first.kind === 'weekly'
                      ? t('statuses.weekly')
                      : t('statuses.dateRangeType'))}
                  </p>
                  <p className="mt-0.5 text-sm text-[color:var(--tx2)]">
                    {first.kind === 'weekly'
                      ? `${daysText} · ${first.startTime}–${first.endTime} · ${first.timezone}`
                      : describeSchedule(first, i18n.resolvedLanguage)}
                  </p>
                </div>
                <button
                  aria-label={t('statuses.removePlan')}
                  className="rounded-full p-2 text-lg leading-none text-[color:var(--tx3)] hover:bg-[color:var(--panel)] hover:text-[color:var(--tx)] disabled:opacity-50"
                  disabled={deleteSchedule.isPending}
                  onClick={() => void removeGroup(group)}
                  type="button"
                >
                  {isDeleting ? '…' : '×'}
                </button>
              </div>
            )
          })}
        </div>
      ) : (
        <EmptyState>{t('statuses.noSchedules')}</EmptyState>
      )}

      <FormError>{deleteError}</FormError>

      {editorOpen ? (
        <form
          className="grid gap-4 rounded-2xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-4 md:p-5"
          onSubmit={submit}
        >
          <div className="grid gap-3 md:grid-cols-[minmax(0,0.65fr)_minmax(0,1.35fr)]">
            <label className="grid gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--tx3)]">
              {t('statuses.type')}
              <select
                className="admin-input h-11 text-sm font-normal normal-case tracking-normal text-[color:var(--tx)]"
                onChange={(event) => setScheduleKind(event.target.value as UserStatusScheduleKind)}
                value={scheduleKind}
              >
                <option value="weekly">{t('statuses.weekly')}</option>
                <option value="date_range">{t('statuses.dateRangeType')}</option>
              </select>
            </label>
            <label className="grid gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--tx3)]">
              {t('statuses.optionalLabel')}
              <input
                className="admin-input h-11 text-sm font-normal normal-case tracking-normal text-[color:var(--tx)]"
                onChange={(event) => setScheduleLabel(event.target.value)}
                placeholder={t('statuses.scheduleLabelPlaceholder')}
                value={scheduleLabel}
              />
            </label>
          </div>

          {scheduleKind === 'weekly' ? (
            <>
              <div aria-label={t('statuses.day')} className="flex flex-wrap gap-2">
                {WEEKDAYS.map((day) => (
                  <button
                    aria-pressed={days.includes(day)}
                    className={`h-11 min-w-11 rounded-full px-3 text-sm font-semibold transition-colors ${days.includes(day)
                      ? 'bg-[color:var(--tx)] text-[color:var(--panel)]'
                      : 'border border-[color:var(--sep)] text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)]'}`}
                    key={day}
                    onClick={() => setDays((current) => current.includes(day)
                      ? current.filter((value) => value !== day)
                      : [...current, day])}
                    type="button"
                  >
                    {(labels[day] ?? '').slice(0, 2)}
                  </button>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_1fr_1.1fr] lg:items-end">
                <label className="grid gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--tx3)]">
                  {t('statuses.startTime')}
                  <input className="admin-input h-11 text-base font-normal tracking-normal text-[color:var(--tx)]" onChange={(event) => setStartTime(event.target.value)} type="time" value={startTime} />
                </label>
                <span className="hidden pb-3 text-[color:var(--tx3)] lg:block">—</span>
                <label className="grid gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--tx3)]">
                  {t('statuses.endTime')}
                  <input className="admin-input h-11 text-base font-normal tracking-normal text-[color:var(--tx)]" onChange={(event) => setEndTime(event.target.value)} type="time" value={endTime} />
                </label>
                <label className="grid gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--tx3)]">
                  {t('statuses.timezone')}
                  <input
                    className="admin-input h-11 text-sm font-normal normal-case tracking-normal text-[color:var(--tx)]"
                    list="status-time-zone-options"
                    onChange={(event) => setTimezone(event.target.value)}
                    value={timezone}
                  />
                  <datalist id="status-time-zone-options">
                    {timeZoneOptions.map((timeZone) => <option key={timeZone} value={timeZone} />)}
                  </datalist>
                </label>
              </div>
            </>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--tx3)]">
                {t('statuses.starts')}
                <input className="admin-input h-11 text-sm font-normal normal-case tracking-normal text-[color:var(--tx)]" onChange={(event) => setStartsAt(event.target.value)} required type="datetime-local" value={startsAt} />
              </label>
              <label className="grid gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--tx3)]">
                {t('statuses.ends')}
                <input className="admin-input h-11 text-sm font-normal normal-case tracking-normal text-[color:var(--tx)]" onChange={(event) => setEndsAt(event.target.value)} required type="datetime-local" value={endsAt} />
              </label>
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
