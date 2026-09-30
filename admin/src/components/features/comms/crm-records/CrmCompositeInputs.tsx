import { clientCurrencies } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'

export const CrmCompositeInputs = ({ type, value, onChange, disabled }: {
  type: 'personal_name' | 'location' | 'currency'; value: unknown;
  onChange: (value: unknown) => void; disabled?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const object = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {}
  const members = type === 'personal_name' ? ['first', 'last', 'full']
    : type === 'location' ? ['line1', 'line2', 'city', 'region', 'postal', 'country', 'lat', 'lng'] : ['amount', 'currency']
  const update = (key: string, next: unknown) => {
    const changed = { ...object }
    if (next === '') delete changed[key]
    else changed[key] = next
    onChange(Object.keys(changed).length ? changed : null)
  }
  return <div className="grid gap-3 sm:grid-cols-2">
    {members.map((key) => <FormField key={key} label={t(`profiles.members.${key}`)}>
      {key === 'currency' ? <Select disabled={disabled} value={String(object[key] ?? '')}
        onChange={(event) => update(key, event.target.value)}>
        <option value="">{t('fields.emptyValue')}</option>
        {clientCurrencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
      </Select> : <Input disabled={disabled} value={String(object[key] ?? '')}
        inputMode={key === 'amount' ? 'decimal' : undefined}
        maxLength={key === 'country' ? 2 : key === 'postal' ? 32 : key === 'full' ? 250 : key === 'amount' ? 100
          : ['first', 'last', 'city', 'region'].includes(key) ? 120 : 200}
        max={key === 'lat' ? 90 : key === 'lng' ? 180 : undefined}
        min={key === 'lat' ? -90 : key === 'lng' ? -180 : undefined}
        onChange={(event) => update(key, event.target.value === '' ? '' : key === 'lat' || key === 'lng'
          ? Number(event.target.value) : key === 'country' ? event.target.value.toUpperCase() : event.target.value)}
        step="any" type={key === 'lat' || key === 'lng' ? 'number' : 'text'}
      />}
    </FormField>)}
  </div>
}
