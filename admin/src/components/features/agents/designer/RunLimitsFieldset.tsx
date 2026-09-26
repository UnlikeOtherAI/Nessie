import type { RunLimitsField, RunLimitsFormState } from '../../../../facades/designer/run-limits'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'

type RunLimitField = {
  key: RunLimitsField
  // Duration accepts fractions of a minute; the counting dimensions are whole
  // numbers.
  step: string
}

const RUN_LIMIT_FIELDS: RunLimitField[] = [
  {
    key: 'maxTokens',
    step: '1',
  },
  {
    key: 'maxToolCalls',
    step: '1',
  },
  {
    key: 'maxIterations',
    step: '1',
  },
  {
    key: 'maxDurationMinutes',
    step: 'any',
  },
  {
    key: 'maxCostCents',
    step: '1',
  },
]

type RunLimitsFieldsetProps = {
  /**
   * Show the fields, not theirs to change. `<fieldset disabled>` is the
   * platform's own way to say it: every control inside inherits the disabled
   * state, so a field added later cannot forget to.
   */
  disabled?: boolean
  onChange: (field: RunLimitsField, value: string) => void
  value: RunLimitsFormState
}

/**
 * Optional explicit per-run caps (`Agent.runLimits`). Leaving a field blank is
 * the default and means that dimension is governed only by the deployment
 * backstop; clearing every field removes the agent's explicit limits entirely.
 *
 * The legend carries {@link FieldLabel}'s exact classes rather than importing
 * that component: a `<legend>` cannot be a `<label htmlFor>`, so this is the
 * one place that class string is legitimately written out a second time.
 */
export const RunLimitsFieldset = ({
  disabled = false,
  onChange,
  value,
}: RunLimitsFieldsetProps) => {
  const { t } = useTranslation('agents')
  return (
  <fieldset
    className="grid gap-1.5 border-0 p-0"
    data-testid="agent-run-limits"
    disabled={disabled}
  >
    <legend className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]">
      {t('designer.runLimits.title')}
    </legend>
    <p className="text-xs text-[color:var(--tx3)]">
      {t('designer.runLimits.description')}
    </p>
    <div className="grid gap-3 sm:grid-cols-2">
      {RUN_LIMIT_FIELDS.map((field) => (
        <FormField help={t(`designer.runLimits.fields.${field.key}.hint`)} key={field.key} label={t(`designer.runLimits.fields.${field.key}.label`)}>
          <Input
            autoComplete="off"
            inputMode="decimal"
            min="0"
            onChange={(event) => onChange(field.key, event.target.value)}
            placeholder={t('designer.runLimits.noLimit')}
            step={field.step}
            type="number"
            value={value[field.key]}
          />
        </FormField>
      ))}
    </div>
  </fieldset>
  )
}
