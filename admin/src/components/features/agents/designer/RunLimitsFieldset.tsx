import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'

/** Customer financial control for every new run of this agent. */
export const RunLimitsFieldset = ({ disabled = false, onChange, value }: {
  disabled?: boolean
  onChange: (value: string) => void
  value: string
}) => {
  const { t } = useTranslation('agents')
  return (
    <fieldset className="grid gap-2 border-0 p-0" data-testid="agent-run-credit-cap" disabled={disabled}>
      <legend className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]">
        {t('designer.runLimits.creditTitle')}
      </legend>
      <FormField help={t('designer.runLimits.creditHelp')} label={t('designer.runLimits.creditLabel')}>
        <Input
          autoComplete="off"
          inputMode="decimal"
          onChange={(event) => onChange(event.target.value)}
          placeholder={t('designer.runLimits.noLimit')}
          type="text"
          value={value}
        />
      </FormField>
    </fieldset>
  )
}
