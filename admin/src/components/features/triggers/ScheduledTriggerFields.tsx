import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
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

const CRON_PRESETS = [
  { key: 'hourly', cron: '0 * * * *' },
  { key: 'daily', cron: '0 9 * * *' },
  { key: 'weekdays', cron: '0 9 * * 1-5' },
  { key: 'weekly', cron: '0 9 * * 1' },
  { key: 'monthly', cron: '0 9 1 * *' },
]

export const ScheduledTriggerFields = ({
  form,
  isEditMode,
  setForm,
}: ScheduledTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  return (
  <section className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
    <div className="grid gap-4 md:grid-cols-2">
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-schedule-mode">
          {t('fields.scheduleMode')}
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
          <option value="once">{t('fields.oneOff')}</option>
          <option value="cron">{t('fields.cron')}</option>
        </select>
      </div>

      {form.scheduleMode === 'once' ? (
        <div className="grid gap-1.5">
          <label className={fieldLabelClass} htmlFor="trigger-next-run">
            {t('fields.runAt')}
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
            <label className={fieldLabelClass} htmlFor="trigger-cron">
              {t('fields.cronExpression')}
            </label>
            <input
              className="admin-input"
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
            <div className="flex flex-wrap gap-1.5">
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
                  {t(`fields.presets.${preset.key}`)}
                </button>
              ))}
            </div>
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

          <div className="flex items-start gap-3 md:col-span-2">
            <Switch
              checked={form.rollingStatus}
              label={t('summary.rolling')}
              onChange={(next) =>
                setForm((current) => ({ ...current, rollingStatus: next }))
              }
            />
            <div className="grid gap-0.5">
              <span className="text-sm text-[color:var(--tx)]">
                {t('summary.rolling')}
              </span>
              <span className="text-xs leading-4 text-[color:var(--tx3)]">
                {t('fields.rollingHelp')}
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  </section>
  )
}
