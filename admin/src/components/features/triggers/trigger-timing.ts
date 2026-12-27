import type { AgentTriggerRecord } from '../../../lib/api-client'
import type { SubmitPayload, TriggerFormState } from './trigger-config'

export const getLocalTimezone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

const padNumber = (value: number): string => value.toString().padStart(2, '0')

export const toDatetimeLocalValue = (value?: string): string => {
  if (!value) return ''
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return ''
  return [parsed.getFullYear(), padNumber(parsed.getMonth() + 1), padNumber(parsed.getDate())].join('-')
    + `T${padNumber(parsed.getHours())}:${padNumber(parsed.getMinutes())}`
}

export const toIsoString = (value: string): string | undefined => {
  if (!value) return undefined
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

export const readIntervalMinutes = (value: string): number | undefined => {
  const minutes = Number(value)
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : undefined
}

/** The scheduler recalculates the clock after a cadence or end change. Even a queued form may
 * still hold its previous value. Only a more recent edit of First run overrides the reply. */
export const withCurrentFirstRun = (
  form: TriggerFormState, saved?: AgentTriggerRecord, acceptedEdit = 0,
): TriggerFormState => {
  if (saved?.type !== 'interval' || (form.firstRunEdit ?? 0) > acceptedEdit) return form
  const nextRunAt = toDatetimeLocalValue(saved.nextRunAt)
  return nextRunAt === form.nextRunAt ? form : { ...form, nextRunAt }
}

/** Minute-resolution fields are a display, never a request to rewrite the saved clock. */
export const preserveUneditedTriggerTiming = (
  payload: SubmitPayload, form: TriggerFormState, trigger: AgentTriggerRecord,
): SubmitPayload => {
  if (form.triggerType !== trigger.type || !['interval', 'scheduled'].includes(trigger.type)) return payload
  const patch = { ...payload }
  if (form.nextRunAt === toDatetimeLocalValue(trigger.nextRunAt)) delete patch.nextRunAt
  if (!patch.config) return patch
  const config = { ...patch.config }
  const prior = trigger.config ?? {}
  if (trigger.type === 'interval' && config.interval_minutes === prior.interval_minutes) {
    delete config.interval_minutes
  }
  if (trigger.type === 'scheduled') {
    if (form.cron.trim() === (typeof prior.cron === 'string' ? prior.cron.trim() : '')) delete config.cron
    const timezone = typeof prior.timezone === 'string' ? prior.timezone : getLocalTimezone()
    if (form.timezone.trim() === timezone.trim()) delete config.timezone
  }
  const priorUntil = typeof prior.until === 'string' ? toDatetimeLocalValue(prior.until) : ''
  if (form.until === priorUntil) delete config.until
  else if (!form.until) config.until = null
  if (Object.keys(config).length > 0) patch.config = config
  else delete patch.config
  return patch
}
