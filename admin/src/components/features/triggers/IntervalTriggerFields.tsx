import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import { RollingStatusField } from './RollingStatusField'

type IntervalTriggerFieldsProps = {
  error?: string
  form: TriggerFormState
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

export const IntervalTriggerFields = ({
  error,
  form,
  setForm,
}: IntervalTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  return (
  <section className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
    <div className="grid gap-4 md:grid-cols-2">
      <FormField error={error} id="trigger-interval-minutes" label={t('fields.everyNMinutes')} required>
        <Input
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
      </FormField>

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
              firstRunEdit: (current.firstRunEdit ?? 0) + 1,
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

      <RollingStatusField checked={form.rollingStatus}
        onChange={(rollingStatus) => setForm((current) => ({ ...current, rollingStatus }))} />
    </div>
  </section>
  )
}
