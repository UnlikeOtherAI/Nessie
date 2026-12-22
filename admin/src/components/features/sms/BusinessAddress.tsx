import { useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { useSmsAction } from '../../../facades/sms/hooks'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { smsCountryName } from '../../../facades/sms/display'
import { SmsError } from './SmsPage'
import { SmsOperation } from './SmsOperation'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import { countryOptions } from '../../../lib/countries'
import { z } from 'zod'

export const fieldLimits = { customerName: 160, street: 255, city: 100, region: 100, postalCode: 32, country: 2 }
const AddressFields = z.object({ customerName: z.string(), street: z.string(), city: z.string(),
  region: z.string(), postalCode: z.string(), country: z.string() })
const AddressDraft = z.object({ fields: AddressFields,
  submittedFields: AddressFields.nullable().default(null),
  idempotencyKey: z.string().uuid(), held: z.boolean() })
/** An address to offer in the new-address form, such as the registered office an official register returned. */
export type SmsAddressSuggestion = z.infer<typeof AddressFields>
/** Refusals that settle the attempt, so the next save is a new request rather than a replay. */
const settledRefusals: ReadonlySet<string | undefined> = new Set(['ADDRESS_REFUSED', 'VALIDATION_ERROR'])

/**
 * A ready business address for the provider. `autoSelect` decides which fitting address is used without asking:
 * the only one, or (for a number purchase) the first one.
 */
export type BusinessAddressProps = {
  application: SmsApplication; business: SmsBusiness; value: string; onChange: (id: string) => void
  restriction?: 'none' | 'any' | 'local' | 'foreign'; label?: string; autoSelect?: 'only' | 'first'
  suggestion?: SmsAddressSuggestion
  /** Where a new address starts when nobody has chosen its country yet: the business's registered country. */
  defaultCountry?: string
}

export const useBusinessAddress = ({ application, business, value, onChange, restriction = 'any',
  autoSelect = 'only', suggestion, defaultCountry }: BusinessAddressProps) => {
  const { t, i18n } = useTranslation('sms')
  const { t: commonT } = useTranslation('common')
  const action = useSmsAction()
  const [creating, setCreating] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [initial] = useState(() => ({ fields: { customerName: business.name, street: business.address,
    city: business.city,
    region: '', postalCode: business.postalCode, country: business.country
      || business.addresses.find((row) => row.state === 'ready')?.country || application.country },
  idempotencyKey: crypto.randomUUID(), held: false, submittedFields: null as z.infer<typeof AddressFields> | null }))
  const recovery = useDraft(draftKey('sms-address', application.id), { initial,
    revive: (value) => { const parsed = AddressDraft.safeParse(value); return parsed.success ? parsed.data : null },
  })
  const { fields, idempotencyKey } = recovery.draft
  const currentDraft = useRef(recovery.draft)
  currentDraft.current = recovery.draft
  const setFields = (values: typeof fields) => {
    recovery.setDraft({ ...recovery.draft, fields: values }); void recovery.flush()
  }
  useEffect(() => { if (recovery.restored) setCreating(true) }, [recovery.restored])
  const allowed = (country: string) => restriction === 'local' ? country === application.country
    : restriction === 'foreign' ? country !== application.country : true
  const usable = business.addresses.filter((row) => row.state === 'ready' && allowed(row.country))
  const preferred = usable.length === 1 || autoSelect === 'first' ? usable[0]?.id : undefined
  // A fitting address is used without asking; the chooser stays to change it.
  useEffect(() => { if (!value && preferred) onChange(preferred) }, [value, preferred, onChange])
  // A suggested address opens the new-address form filled in, still editable, when no fitting address is chosen
  // and no earlier attempt is in flight. Each suggestion is offered once.
  const offered = useRef('')
  const suggested = suggestion ? JSON.stringify(suggestion) : ''
  useEffect(() => {
    if (!suggestion || offered.current === suggested || value || preferred || recovery.draft.held
      || recovery.restored || !allowed(suggestion.country)) return
    offered.current = suggested
    setFields(suggestion)
    setCreating(true)
    // Keyed on the suggestion's content: a new object with the same address is the same offer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggested, value, preferred, recovery.restored])
  const valid = (Object.keys(fields) as (keyof typeof fields)[]).every((key) =>
    fields[key].trim().length > 0 && fields[key].trim().length <= fieldLimits[key])
    && /^[A-Z]{2}$/.test(fields.country) && allowed(fields.country)
  const begin = () => {
    setAttempted(false)
    if (defaultCountry && allowed(defaultCountry) && fields.country === initial.fields.country) {
      setFields({ ...fields, country: defaultCountry })
    }
    setCreating(true)
  }
  const save = () => {
    setAttempted(true)
    if (!valid) return
    const submittedFields = recovery.draft.held && recovery.draft.submittedFields
      ? recovery.draft.submittedFields : fields
    const sentSignature = JSON.stringify(submittedFields)
    recovery.setDraft({ ...recovery.draft, held: true, submittedFields }); void recovery.flush()
    action.mutate({ path: 'applications/' + application.id + '/addresses',
      body: { ...submittedFields, idempotencyKey } }, { onSuccess: (result) => {
      if (result.state === 'failed') {
        recovery.setDraft({ ...currentDraft.current, idempotencyKey: crypto.randomUUID(),
          held: false, submittedFields: null }); void recovery.flush()
      } else if (result.id && result.state === 'ready') {
        const next = { idempotencyKey: crypto.randomUUID(), held: false, submittedFields: null }
        if (JSON.stringify(currentDraft.current.fields) === sentSignature) {
          onChange(result.id); setCreating(false)
          recovery.clear({ fields: initial.fields, ...next })
        } else {
          // Retire only the accepted request; newer address edits own a fresh attempt.
          recovery.setDraft({ fields: currentDraft.current.fields, ...next }); void recovery.flush()
        }
      }
    }, onError: (error) => {
      if (error instanceof ApiClientError && settledRefusals.has(error.code)) {
        recovery.setDraft({ ...currentDraft.current, idempotencyKey: crypto.randomUUID(),
          held: false, submittedFields: null }); void recovery.flush()
      }
    } })
  }
  const cancel = () => { setAttempted(false); setCreating(false) }
  return { t, i18n, commonT, action, fields, setFields, creating, usable, attempted, begin, save, cancel }
}

export const BusinessAddress = (props: BusinessAddressProps) => {
  const { business, value, onChange, restriction = 'any', label } = props
  const { t, i18n, commonT, action, fields, setFields, creating, usable, attempted, begin, save, cancel } =
    useBusinessAddress(props)
  return <div className="grid gap-3">
    <FormField label={label ?? t('numberAddress')} help={t('addressRequirement.' + restriction)}>
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t('selectAddress')}</option>
        {usable.map((row) =>
          <option key={row.id} value={row.id}>{row.street}, {row.city}
            {' · ' + smsCountryName(row.country, i18n.resolvedLanguage)}</option>)}
      </Select>
    </FormField>
    {business.addresses.filter((row) => row.operationId && ['dispatching', 'uncertain'].includes(row.state))
      .map((row) => <SmsOperation key={row.id} operation={{ id: row.operationId!, kind: 'address', state: row.state }} />)}
    {!creating ? <div><button type="button" className="admin-button admin-button-secondary"
      onClick={begin}>{t('addBusinessAddress')}</button></div> : <fieldset className="grid gap-3">
      <legend className="mb-3 font-medium">{t('addBusinessAddress')}</legend>
      {(Object.keys(fields) as (keyof typeof fields)[]).map((key) => <FormField key={key}
        error={attempted && !fields[key].trim() ? commonT('required') : undefined}
        required label={t('addressFields.' + key)}>
        {key === 'country' ? <Select value={fields.country}
          onChange={(event) => {
            setFields({ ...fields, country: event.target.value })
          }}>
          {countryOptions(i18n.resolvedLanguage).map((country) => <option key={country.code} value={country.code}>
            {country.name}</option>)}
        </Select> : <Input value={fields[key]} maxLength={fieldLimits[key]}
          onChange={(event) => {
            setFields({ ...fields, [key]: event.target.value })
          }} />}
      </FormField>)}
      <div className="flex flex-wrap gap-3"><button type="button" className="admin-button admin-button-secondary"
        disabled={action.isPending} onClick={cancel}>{t('cancelAddress')}</button>
        <button type="button" className="admin-button admin-button-primary" disabled={action.isPending}
          onClick={save}>{t('saveAddress')}</button></div>
    </fieldset>}
    <SmsError error={smsErrorMessage(action.error)} />
  </div>
}
