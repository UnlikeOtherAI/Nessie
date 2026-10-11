import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { useSmsAction } from '../../../facades/sms/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { smsCountryName } from '../../../facades/sms/display'
import { SmsError } from './SmsPage'
import { SmsOperation } from './SmsOperation'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { countryOptions } from '../../../lib/countries'
import { z } from 'zod'

const AddressDraft = z.object({ fields: z.object({ customerName: z.string(), street: z.string(), city: z.string(),
  region: z.string(), postalCode: z.string(), country: z.string() }),
idempotencyKey: z.string().uuid(), held: z.boolean() })

export const BusinessAddress = ({ application, business, value, onChange, restriction = 'any', label }: {
  application: SmsApplication; business: SmsBusiness; value: string; onChange: (id: string) => void
  restriction?: 'none' | 'any' | 'local' | 'foreign'; label?: string
}) => {
  const { t, i18n } = useTranslation('sms')
  const action = useSmsAction()
  const [creating, setCreating] = useState(false)
  const [initial] = useState(() => ({ fields: { customerName: business.name, street: business.address,
    city: business.city,
    region: '', postalCode: business.postalCode, country: business.country
      || business.addresses.find((row) => row.state === 'ready')?.country || application.country },
  idempotencyKey: crypto.randomUUID(), held: false }))
  const recovery = useDraft(draftKey('sms-address', application.id), { initial,
    revive: (value) => { const parsed = AddressDraft.safeParse(value); return parsed.success ? parsed.data : null },
  })
  const { fields, idempotencyKey } = recovery.draft
  const setFields = (values: typeof fields) => {
    recovery.setDraft({ ...recovery.draft, fields: values }); void recovery.flush()
  }
  useEffect(() => { if (recovery.restored) setCreating(true) }, [recovery.restored])
  const allowed = (country: string) => restriction === 'local' ? country === application.country
    : restriction === 'foreign' ? country !== application.country : true
  const valid = fields.customerName.trim() && fields.street.trim() && fields.city.trim()
    && fields.postalCode.trim() && /^[A-Z]{2}$/.test(fields.country) && allowed(fields.country)
  return <div className="grid gap-3">
    <FormField label={label ?? t('numberAddress')} help={t('addressRequirement.' + restriction)}>
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t('selectAddress')}</option>
        {business.addresses.filter((row) => row.state === 'ready' && allowed(row.country)).map((row) =>
          <option key={row.id} value={row.id}>{row.street}, {row.city}
            {' · ' + smsCountryName(row.country, i18n.resolvedLanguage)}</option>)}
      </Select>
    </FormField>
    {business.addresses.filter((row) => row.operationId && ['dispatching', 'uncertain'].includes(row.state))
      .map((row) => <SmsOperation key={row.id} operation={{ id: row.operationId!, kind: 'address', state: row.state }} />)}
    {!creating ? <div><button type="button" className="admin-button admin-button-secondary"
      onClick={() => setCreating(true)}>{t('addBusinessAddress')}</button></div> : <fieldset className="grid gap-3">
      <legend className="mb-3 font-medium">{t('addBusinessAddress')}</legend>
      {(Object.keys(fields) as (keyof typeof fields)[]).map((key) => <FormField key={key} label={t('addressFields.' + key)}>
        {key === 'country' ? <Select value={fields.country}
          onChange={(event) => setFields({ ...fields, country: event.target.value })}>
          {countryOptions(i18n.resolvedLanguage).map((country) => <option key={country.code} value={country.code}>
            {country.name}</option>)}
        </Select> : <Input value={fields[key]} maxLength={255}
          onChange={(event) => setFields({ ...fields, [key]: event.target.value })} />}
      </FormField>)}
      <div className="flex flex-wrap gap-3"><button type="button" className="admin-button admin-button-secondary"
        disabled={action.isPending} onClick={() => setCreating(false)}>{t('cancelAddress')}</button>
        <button type="button" className="admin-button admin-button-primary" disabled={!valid || action.isPending}
          onClick={() => {
            recovery.setDraft({ ...recovery.draft, held: true }); void recovery.flush()
            action.mutate({ path: 'applications/' + application.id + '/addresses',
            body: { ...fields, idempotencyKey } }, { onSuccess: (result) => {
            if (result.id && result.state !== 'uncertain' && result.state !== 'dispatching') {
              onChange(result.id); setCreating(false)
              recovery.clear({ fields: initial.fields, idempotencyKey: crypto.randomUUID(), held: false })
            }
          } })
          }}>{t('saveAddress')}</button></div>
    </fieldset>}
    <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
  </div>
}
