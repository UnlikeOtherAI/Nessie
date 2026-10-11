import { clientCurrencies } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { countryOptions } from '../../../../lib/countries'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'

/**
 * A name, an address or an amount, as the few inputs a person expects: first
 * and last name; street, city, postal code, region and a country chosen by
 * name. The members the CRM also keeps (a full name, coordinates) stay out of
 * the way until a record already holds them.
 */
export const CrmCompositeInputs = ({ type, value, onChange, disabled }: {
  type: 'personal_name' | 'location' | 'currency'; value: unknown;
  onChange: (value: unknown) => void; disabled?: boolean
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const object = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {}
  const members = type === 'personal_name' ? ['first', 'last', ...(object.full != null ? ['full'] : [])]
    : type === 'location' ? ['line1', 'line2', 'city', 'postal', 'region', 'country',
      ...(object.lat != null || object.lng != null ? ['lat', 'lng'] : [])]
      : ['amount', 'currency']
  const update = (key: string, next: unknown) => {
    const changed = { ...object }
    if (next === '') delete changed[key]
    else changed[key] = next
    onChange(Object.keys(changed).length ? changed : null)
  }
  const wide = (key: string) => ['line1', 'line2', 'full'].includes(key) ? 'sm:col-span-2' : undefined
  return <div className="grid gap-3 sm:grid-cols-2">
    {members.map((key) => <FormField className={wide(key)} key={key} label={t(`profiles.members.${key}`)}>
      {key === 'currency' ? <Select disabled={disabled} value={String(object[key] ?? '')}
        onChange={(event) => update(key, event.target.value)}>
        <option value="">{t('fields.emptyValue')}</option>
        {clientCurrencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
      </Select> : key === 'country' ? <Select disabled={disabled} value={String(object[key] ?? '')}
        onChange={(event) => update(key, event.target.value)}>
        <option value="">{t('fields.emptyValue')}</option>
        {countryOptions(i18n.resolvedLanguage).map((country) =>
          <option key={country.code} value={country.code}>{country.name}</option>)}
      </Select> : <Input disabled={disabled} value={String(object[key] ?? '')}
        autoComplete={key === 'line1' ? 'address-line1' : key === 'line2' ? 'address-line2'
          : key === 'city' ? 'address-level2' : key === 'postal' ? 'postal-code' : key === 'region' ? 'address-level1'
            : key === 'first' ? 'given-name' : key === 'last' ? 'family-name' : undefined}
        inputMode={key === 'amount' ? 'decimal' : undefined}
        maxLength={key === 'postal' ? 32 : key === 'full' ? 250 : key === 'amount' ? 100
          : ['first', 'last', 'city', 'region'].includes(key) ? 120 : 200}
        max={key === 'lat' ? 90 : key === 'lng' ? 180 : undefined}
        min={key === 'lat' ? -90 : key === 'lng' ? -180 : undefined}
        onChange={(event) => update(key, event.target.value === '' ? '' : key === 'lat' || key === 'lng'
          ? Number(event.target.value) : event.target.value)}
        step="any" type={key === 'lat' || key === 'lng' ? 'number' : 'text'}
      />}
    </FormField>)}
  </div>
}
