import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateStatusSchedule, useDeleteStatusSchedule } from '../../../facades/statuses/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { UserStatusRecord, UserStatusScheduleRecord } from '../../../lib/api-client'
import type { AdminItem, AdminSheet, FormValues } from '../../../lib/native-admin-presentation'
import { dayLabels, describeSchedule, groupStatusSchedules } from '../../../components/features/statuses/status-presentation'
import { getTimeZoneOptions, WEEKDAYS } from '../../../components/features/statuses/status-schedule-options'

const hour = 3_600_000
const timeOfDay = (value: string | undefined) => new Date(Number(value)).toTimeString().slice(0, 5)

export function useStatusPlans(status: UserStatusRecord) {
  const { t, i18n } = useTranslation('settings')
  const add = useCreateStatusSchedule()
  const remove = useDeleteStatusSchedule()
  const [start, setStart] = useState<number>()
  const [weekly, setWeekly] = useState(true)
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [error, setError] = useState<string>()
  const [completed, setCompleted] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const zones = useMemo(() => getTimeZoneOptions(zone), [zone])
  const labels = dayLabels(i18n.resolvedLanguage)
  const groups = groupStatusSchedules(status.schedules)
  const statusId = status.id

  async function removeGroup(group: UserStatusScheduleRecord[]) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      for (const plan of group) await remove.mutateAsync({ statusId, scheduleId: plan.id })
    } catch (cause) {
      setError(formErrorMessage(cause, t('statuses.removeScheduleFailed')))
    } finally {
      setBusy(false)
    }
  }

  const items: AdminItem[] = [{ id: 'plans', kind: 'row', label: t('statuses.schedules'),
    detail: groups.length ? t('statuses.planDescription') : t('statuses.noSchedules') }]
  for (const group of groups) {
    const first = group[0]
    if (!first) continue
    const days = WEEKDAYS.filter(day => group.some(plan => plan.dayOfWeek === day)).map(day => labels[day])
    items.push({ id: first.id, kind: 'row',
      label: first.label || t(first.kind === 'weekly' ? 'statuses.weekly' : 'statuses.dateRangeType'),
      detail: first.kind === 'weekly'
        ? days.join(', ') + ' · ' + first.startTime + '–' + first.endTime + ' · ' + first.timezone
        : describeSchedule(first, i18n.resolvedLanguage),
      choices: busy ? [] : [{ id: 'remove', label: t('statuses.removePlan'), danger: true,
        run: () => void removeGroup(group) }] })
  }
  items.push({ id: 'new-plan', kind: 'button', label: t('statuses.addSchedule'), disabled: busy, run: () => {
    setWeekly(true)
    setZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
    setCompleted([])
    setError(undefined)
    setStart(Math.ceil(Date.now() / hour) * hour)
  } })

  async function submit(values: FormValues) {
    if (busy) return
    const label = values.planLabel?.trim() || null
    const days = WEEKDAYS.filter(day => values['day-' + day] === 'true' && !completed.includes(day))
    if (weekly && !days.length) return setError(t('statuses.chooseDays'))
    const inputs = weekly ? days.map(dayOfWeek => ({
      statusId, label, kind: 'weekly' as const, dayOfWeek, timezone: zone,
      startTime: timeOfDay(values.from), endTime: timeOfDay(values.until),
    })) : [{
      statusId, label, kind: 'date_range' as const,
      startsAt: new Date(Number(values.starts)).toISOString(), endsAt: new Date(Number(values.ends)).toISOString(),
    }]
    let created = 0
    setBusy(true)
    setError(undefined)
    try {
      for (const input of inputs) {
        await add.mutateAsync(input)
        created++
      }
      setStart(undefined)
    } catch (cause) {
      const message = formErrorMessage(cause, t('statuses.addScheduleFailed'))
      if (created) setCompleted([...completed, ...days.slice(0, created)])
      setError(created
        ? t('statuses.partialScheduleFailure', { created, total: inputs.length, error: message }) : message)
    } finally {
      setBusy(false)
    }
  }

  const close = () => { if (!busy) { setError(undefined); setStart(undefined) } }
  let sheet: AdminSheet | undefined
  if (start !== undefined) {
    const fields: AdminItem[] = [
      { id: 'type', kind: 'chips', label: t('statuses.type'), selected: weekly ? 'weekly' : 'range', choices: [
        { id: 'weekly', label: t('statuses.weekly'), run: () => { if (!busy) setWeekly(true) } },
        { id: 'range', label: t('statuses.dateRangeType'), run: () => { if (!busy) setWeekly(false) } },
      ] },
      { id: 'planLabel', kind: 'field', form: 'plan', value: '', label: t('statuses.optionalLabel'), disabled: busy },
    ]
    if (weekly) {
      for (const day of WEEKDAYS) {
        if (completed.includes(day)) continue
        fields.push({ id: 'day-' + day, kind: 'toggle', form: 'plan', label: labels[day] ?? '',
          value: String(day > 0 && day < 6), disabled: busy })
      }
      fields.push(
        { id: 'from', kind: 'time', label: t('statuses.startTime'), form: 'plan', disabled: busy,
          value: String(new Date(2024, 0, 1, 12).getTime()) },
        { id: 'until', kind: 'time', label: t('statuses.endTime'), form: 'plan', disabled: busy,
          value: String(new Date(2024, 0, 1, 13).getTime()) },
        { id: 'zone', kind: 'select', label: t('statuses.timezone'), selected: zone,
          choices: zones.map(id => ({ id, label: id, run: () => { if (!busy) setZone(id) } })) },
      )
    } else fields.push(
      { id: 'starts', kind: 'dateTime', form: 'plan', label: t('statuses.starts'), value: String(start),
        disabled: busy },
      { id: 'ends', kind: 'dateTime', form: 'plan', label: t('statuses.ends'), value: String(start + hour),
        disabled: busy },
    )
    fields.push({ id: 'submit', kind: 'submit', label: t('statuses.addSchedule'), primary: true, disabled: busy,
      form: 'plan', run: values => void submit(values) },
    { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: close })
    sheet = { title: t('statuses.addSchedule'), close, items: fields }
  }
  if (error) (sheet?.items ?? items).unshift({ id: 'plan-error', kind: 'notice', tone: 'danger', label: error })
  return { items, sheet, busy }
}
