import { useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { describeRepeatingSchedule, isCustomScheduleExpression } from '../../../lib/schedule-words'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { fieldErrorAria, renderFieldError } from '../../shared/FormFieldError'
import type { TriggerFieldErrors } from './trigger-refusals'
import {
  fieldLabelClass,
  type ScheduleMode,
  type TriggerFormState,
} from './trigger-config'
import { RollingStatusField } from './RollingStatusField'

type ScheduledTriggerFieldsProps = {
  clearTimingError: () => void
  errors: TriggerFieldErrors
  form: TriggerFormState
  isEditMode: boolean
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

export const CRON_PRESETS = [
  { key: 'hourly', cron: '0 * * * *' },
  { key: 'daily', cron: '0 9 * * *' },
  { key: 'weekdays', cron: '0 9 * * 1-5' },
  { key: 'weekly', cron: '0 9 * * 1' },
  { key: 'monthly', cron: '0 9 1 * *' },
]

const isCustomTiming = (cron: string): boolean =>
  Boolean(cron.trim()) && isCustomScheduleExpression(cron)

/**
 * The timing expression, under Advanced. It opens on its own only for a
 * schedule that already has a custom timing, and only once: a fold that
 * tracked the text would snap shut mid-typing the moment a half-written
 * expression happened to read as a preset.
 */
const AdvancedTiming = ({ cron, error, onChange }: {
  cron: string
  error?: string
  onChange: (cron: string) => void
}) => {
  const { t } = useTranslation('triggers')
  const [initiallyOpen] = useState(() => isCustomTiming(cron))
  return (
    <details className="mt-1" data-testid="trigger-schedule-advanced" open={initiallyOpen}>
      <summary className="cursor-pointer text-xs text-[color:var(--tx3)]">{t('fields.advanced')}</summary>
      <div className="mt-2 grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-cron">
          {t('fields.timingExpression')}
        </label>
        <Input
          {...fieldErrorAria('trigger-repeats', error)}
          id="trigger-cron"
          mono
          onChange={(event) => onChange(event.target.value)}
          placeholder="0 9 * * 1-5"
          value={cron}
        />
        <span className="text-xs text-[color:var(--tx3)]">
          {t('fields.cronHelp')}
        </span>
      </div>
    </details>
  )
}

export const ScheduledTriggerFields = ({
  clearTimingError,
  errors,
  form,
  isEditMode,
  setForm,
}: ScheduledTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  const setTiming = (patch: Partial<Pick<TriggerFormState, 'scheduleMode' | 'nextRunAt' | 'cron'>>) => {
    clearTimingError()
    setForm((current) => ({ ...current, ...patch }))
  }
  return (
  <section className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
    <div className="grid items-start gap-4 md:grid-cols-2">
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-schedule-mode">
          {t('fields.scheduleMode')}
        </label>
        <Select
          disabled={isEditMode}
          id="trigger-schedule-mode"
          onChange={(event) => setTiming({ scheduleMode: event.target.value as ScheduleMode })}
          value={form.scheduleMode}
        >
          <option value="once">{t('fields.oneOff')}</option>
          <option value="cron">{t('fields.cron')}</option>
        </Select>
      </div>

      {form.scheduleMode === 'once' ? (
        <FormField error={errors.nextRunAt} id="trigger-next-run" label={t('fields.runAt')} required={!isEditMode}>
          <Input
            onChange={(event) => setTiming({ nextRunAt: event.target.value })}
            type="datetime-local"
            value={form.nextRunAt}
          />
        </FormField>
      ) : (
        <>
          <div className="grid gap-1.5">
            <span className={fieldLabelClass} id="trigger-repeats-label">{t('fields.repeats')}</span>
            <div {...fieldErrorAria('trigger-repeats', errors.cron)} aria-labelledby="trigger-repeats-label"
              className="flex flex-wrap gap-1.5" id="trigger-repeats" role="group">
              {CRON_PRESETS.map((preset) => (
                <button
                  aria-pressed={form.cron.trim() === preset.cron}
                  className={[
                    'rounded-full border px-2.5 py-1 text-[11px] transition',
                    form.cron.trim() === preset.cron
                      ? 'border-[color:var(--accent)] bg-[var(--accent-soft)] text-[var(--tx)]'
                      : 'border-[color:var(--sep)] text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]',
                  ].join(' ')}
                  key={preset.cron}
                  onClick={() => setTiming({ cron: preset.cron })}
                  type="button"
                >
                  {t(`fields.presets.${preset.key}`)}
                </button>
              ))}
            </div>
            {/* When it runs, in the words every list uses; a timing these words
                do not cover still says so rather than echoing the expression. */}
            {renderFieldError('trigger-repeats', errors.cron, 'trigger-schedule-words') ?? (
              <p className="text-xs text-[color:var(--tx2)]" data-testid="trigger-schedule-words">
                {form.cron.trim()
                  ? t('fields.runsSummary', { summary: describeRepeatingSchedule(form.cron) })
                  : t('fields.chooseRepeat')}
                {isCustomTiming(form.cron) ? ` ${t('fields.customTiming')}` : ''}
              </p>
            )}
            <AdvancedTiming cron={form.cron} error={errors.cron} onChange={(cron) => setTiming({ cron })} />
          </div>

          <div className="grid gap-1.5">
            <label className={fieldLabelClass} htmlFor="trigger-timezone">
              {t('fields.timezone')}
            </label>
            <input
              className="admin-input"
              id="trigger-timezone"
              onChange={(nextEvent) =>
                setForm((current) => ({
                  ...current,
                  timezone: nextEvent.target.value,
                }))
              }
              placeholder="Europe/London"
              value={form.timezone}
            />
          </div>

          <RollingStatusField checked={form.rollingStatus}
            onChange={(rollingStatus) => setForm((current) => ({ ...current, rollingStatus }))} />
        </>
      )}
    </div>
  </section>
  )
}
