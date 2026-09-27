import { useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'

type EventTriggerFieldsProps = {
  form: TriggerFormState
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

/**
 * A system event in words first; the event names and the filter are the
 * technical part, under Advanced. The fold opens on its own while no event is
 * named — a new trigger needs one, and a closed fold would hide the one field
 * standing between the person and a save.
 */
export const EventTriggerFields = ({
  form,
  setForm,
}: EventTriggerFieldsProps) => {
  const { t } = useTranslation('triggers')
  const [initiallyOpen] = useState(() => form.eventNames.trim().length === 0)
  return (
    <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-4">
      <p className="text-sm text-[color:var(--tx2)]">
        {t('fields.eventIntro')}
      </p>
      <details data-testid="trigger-event-advanced" open={initiallyOpen}>
        <summary className="cursor-pointer text-xs text-[color:var(--tx3)]">{t('fields.advanced')}</summary>
        <div className="mt-3 grid gap-4">
          <div className="grid gap-1.5">
            <label className={fieldLabelClass} htmlFor="trigger-event-names">
              {t('fields.eventNames')}
            </label>
            <textarea
              className="admin-input admin-input-compact admin-input-mono min-h-24"
              id="trigger-event-names"
              onChange={(nextEvent) =>
                setForm((current) => ({
                  ...current,
                  eventNames: nextEvent.target.value,
                }))
              }
              placeholder={'task.state_changed\nworkflow.completed'}
              value={form.eventNames}
            />
            <span className="text-xs text-[color:var(--tx3)]">{t('fields.onePerLine')}</span>
          </div>

          <div className="grid gap-1.5">
            <label className={fieldLabelClass} htmlFor="trigger-event-filter">
              {t('fields.eventFilterJson')}
            </label>
            <textarea
              className="admin-input admin-input-compact admin-input-mono min-h-28"
              id="trigger-event-filter"
              onChange={(nextEvent) =>
                setForm((current) => ({
                  ...current,
                  eventFilter: nextEvent.target.value,
                }))
              }
              placeholder={'{\n  "status": "failed"\n}'}
              value={form.eventFilter}
            />
            <span className="text-xs text-[color:var(--tx3)]">{t('fields.eventFilterHelp')}</span>
          </div>
        </div>
      </details>
    </section>
  )
}
