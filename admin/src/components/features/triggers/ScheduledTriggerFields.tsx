import { useState, type Dispatch, type SetStateAction } from 'react'
import { CUSTOM_SCHEDULE_WORDS, describeRepeatingSchedule } from '../../../lib/schedule-words'
import {
  fieldLabelClass,
  type ScheduleMode,
  type TriggerFormState,
} from './trigger-config'
import { Switch } from '../../primitives/Switch'

type ScheduledTriggerFieldsProps = {
  form: TriggerFormState
  isEditMode: boolean
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

const CRON_PRESETS: Array<{ cron: string; label: string }> = [
  { label: 'Hourly', cron: '0 * * * *' },
  { label: 'Daily 9:00', cron: '0 9 * * *' },
  { label: 'Weekdays 9:00', cron: '0 9 * * 1-5' },
  { label: 'Weekly Mon 9:00', cron: '0 9 * * 1' },
  { label: 'Monthly 1st 9:00', cron: '0 9 1 * *' },
]

const isCustomTiming = (cron: string): boolean =>
  Boolean(cron.trim()) && describeRepeatingSchedule(cron) === CUSTOM_SCHEDULE_WORDS

/**
 * The timing expression, under Advanced. It opens on its own only for a
 * schedule that already has a custom timing, and only once: a fold that
 * tracked the text would snap shut mid-typing the moment a half-written
 * expression happened to read as a preset.
 */
const AdvancedTiming = ({ form, setForm }: Pick<ScheduledTriggerFieldsProps, 'form' | 'setForm'>) => {
  const [initiallyOpen] = useState(() => isCustomTiming(form.cron))
  return (
    <details className="mt-1" data-testid="trigger-schedule-advanced" open={initiallyOpen}>
      <summary className="cursor-pointer text-xs text-[color:var(--tx3)]">Advanced</summary>
      <div className="mt-2 grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-cron">
          Timing expression
        </label>
        <input
          className="admin-input admin-input-mono"
          id="trigger-cron"
          onChange={(nextEvent) =>
            setForm((current) => ({
              ...current,
              cron: nextEvent.target.value,
            }))
          }
          placeholder="0 9 * * 1-5"
          value={form.cron}
        />
        <span className="text-xs text-[color:var(--tx3)]">
          Five fields: minute, hour, day of the month, month, day of the week.
        </span>
      </div>
    </details>
  )
}

export const ScheduledTriggerFields = ({
  form,
  isEditMode,
  setForm,
}: ScheduledTriggerFieldsProps) => (
  <section className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
    <div className="grid items-start gap-4 md:grid-cols-2">
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-schedule-mode">
          Schedule mode
        </label>
        <select
          className="admin-input"
          disabled={isEditMode}
          id="trigger-schedule-mode"
          onChange={(nextEvent) =>
            setForm((current) => ({
              ...current,
              scheduleMode: nextEvent.target.value as ScheduleMode,
            }))
          }
          value={form.scheduleMode}
        >
          <option value="once">One-off</option>
          <option value="cron">Repeating</option>
        </select>
      </div>

      {form.scheduleMode === 'once' ? (
        <div className="grid gap-1.5">
          <label className={fieldLabelClass} htmlFor="trigger-next-run">
            Run at
          </label>
          <input
            className="admin-input"
            id="trigger-next-run"
            onChange={(nextEvent) =>
              setForm((current) => ({
                ...current,
                nextRunAt: nextEvent.target.value,
              }))
            }
            type="datetime-local"
            value={form.nextRunAt}
          />
        </div>
      ) : (
        <>
          <div className="grid gap-1.5">
            <span className={fieldLabelClass} id="trigger-repeats-label">Repeats</span>
            <div aria-labelledby="trigger-repeats-label" className="flex flex-wrap gap-1.5" role="group">
              {CRON_PRESETS.map((preset) => (
                <button
                  className={[
                    'rounded-full border px-2.5 py-1 text-[11px] transition',
                    form.cron === preset.cron
                      ? 'border-[color:var(--accent)] bg-[var(--accent-soft)] text-[var(--tx)]'
                      : 'border-[color:var(--sep)] text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]',
                  ].join(' ')}
                  key={preset.cron}
                  onClick={() =>
                    setForm((current) => ({ ...current, cron: preset.cron }))
                  }
                  type="button"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {/* When it runs, in the words every list uses; a timing these words
                do not cover still says so rather than echoing the expression. */}
            <p className="text-xs text-[color:var(--tx2)]" data-testid="trigger-schedule-words">
              {form.cron.trim()
                ? `Runs: ${describeRepeatingSchedule(form.cron)}`
                : 'Choose when it repeats.'}
              {isCustomTiming(form.cron) ? ' (a custom timing, set under Advanced)' : ''}
            </p>
            <AdvancedTiming form={form} setForm={setForm} />
          </div>

          <div className="grid gap-1.5">
            <label className={fieldLabelClass} htmlFor="trigger-timezone">
              Timezone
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

          <div className="flex items-start gap-3 md:col-span-2">
            <Switch
              checked={form.rollingStatus}
              label="Roll quiet runs into one status message"
              onChange={(next) =>
                setForm((current) => ({ ...current, rollingStatus: next }))
              }
            />
            <div className="grid gap-0.5">
              <span className="text-sm text-[color:var(--tx)]">
                Roll quiet runs into one status message
              </span>
              <span className="text-xs leading-4 text-[color:var(--tx3)]">
                When a run reports nothing new, edit the previous message
                instead of posting a new one. Use this for monitoring sweeps,
                not for triggers that publish fresh content each run.
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  </section>
)
