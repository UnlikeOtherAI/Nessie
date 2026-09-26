import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import { Switch } from '../../primitives/Switch'

type IntervalTriggerFieldsProps = {
  form: TriggerFormState
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

export const IntervalTriggerFields = ({
  form,
  setForm,
}: IntervalTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  return (
  <section className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
    <div className="grid gap-4 md:grid-cols-2">
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-interval-minutes">
          {t('fields.everyNMinutes')}
        </label>
        <input
          className="admin-input"
          id="trigger-interval-minutes"
          min="1"
          onChange={(nextEvent) =>
            setForm((current) => ({
              ...current,
              intervalMinutes: nextEvent.target.value,
            }))
          }
          step="1"
          type="number"
          value={form.intervalMinutes}
        />
      </div>

      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-interval-start">
          {t('fields.firstRun')}
        </label>
        <input
          className="admin-input"
          id="trigger-interval-start"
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

      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-interval-until">
          {t('fields.stopAfter')}
        </label>
        <input
          className="admin-input"
          id="trigger-interval-until"
          onChange={(nextEvent) =>
            setForm((current) => ({
              ...current,
              until: nextEvent.target.value,
            }))
          }
          type="datetime-local"
          value={form.until}
        />
        <p className="text-xs text-[color:var(--tx3)]">
          {t('fields.stopAfterHelp')}
        </p>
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
    </div>
  </section>
  )
}
