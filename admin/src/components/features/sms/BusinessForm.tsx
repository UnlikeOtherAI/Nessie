import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError } from './SmsPage'

const fields = ['name', 'registration', 'address', 'city', 'postalCode', 'website', 'representative', 'email'] as const

export const BusinessForm = ({ business, onSaved }: { business?: SmsBusiness; onSaved: (id: string) => void }) => {
  const { t } = useTranslation('sms')
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((key) => [key, business?.[key] ?? ''])))
  const [country, setCountry] = useState(business?.country ?? 'GB')
  const save = useSmsAction()
  return <form className="grid gap-6" onSubmit={(event) => {
    event.preventDefault()
    save.mutate({ path: 'businesses/' + (business?.id ?? 'new'), body: {
      ...values, country, revision: business?.revision,
    } }, { onSuccess: (result) => onSaved(result.id ?? business?.id ?? '') })
  }}>
    <div className="grid gap-5 md:grid-cols-2">
      <FormField label={t('fields.country')} required>
        <Select value={country} onChange={(event) => setCountry(event.target.value)}>
          {['GB', 'CZ', 'DE', 'FR', 'IE', 'US', 'CA', 'AU'].map((code) =>
            <option key={code} value={code}>{t(`countries.${code}`)}</option>)}
        </Select>
      </FormField>
      {fields.map((key) => <FormField key={key} label={t(`fields.${key}`)} required={key !== 'website'}>
        <Input value={values[key]} required={key !== 'website'} type={key === 'email' ? 'email' : 'text'}
          onChange={(event) => setValues({ ...values, [key]: event.target.value })} />
      </FormField>)}
    </div>
    <SmsError error={save.error ? formErrorMessage(save.error, save.error.message) : undefined} />
    <div><button className="admin-button admin-button-primary" disabled={save.isPending} type="submit">
      {t(save.isPending ? 'saving' : 'saveBusiness')}
    </button></div>
  </form>
}
