import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import type { SmsApplication } from '../../../facades/sms/contracts'
import { countryOptions } from '../../../lib/countries'
import { smsRequirementControl, smsRequirementHint, smsRequirementLabel,
  smsRequirementOptions } from '../../../facades/sms/requirement-display'
import { SmsError } from './SmsPage'
import { Icon } from '../../primitives/icons'

type Requirement = SmsApplication['requirements'][number]

/** The business's registered country; the server answers the registration authority from it. */
export const RegisteredCountryField = ({ value, onChange, error }: {
  value: string; onChange: (country: string) => void; error?: string
}) => {
  const { t, i18n } = useTranslation('sms')
  return <FormField label={t('registeredIn')} required error={error}>
    <Select required value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{t('selectCountry')}</option>
      {countryOptions(i18n.resolvedLanguage).map((country) => <option key={country.code} value={country.code}>
        {country.name}</option>)}
    </Select>
  </FormField>
}

/** A quiet register check beside a registration number: a spinner while it runs, a tick on a match, else nothing. */
export type RegisterCheck = 'checking' | 'found' | null
const RegisterMark = ({ check }: { check: RegisterCheck }) => {
  const { t } = useTranslation('sms')
  if (!check) return null
  const label = t(check === 'found' ? 'registerFound' : 'registerChecking')
  return <span role="img" aria-label={label} title={label} className={'pointer-events-none absolute inset-y-0 right-3 '
    + 'flex items-center ' + (check === 'found' ? 'text-[color:var(--success-text)]' : 'text-[color:var(--tx2)]')}>
    <Icon name={check === 'found' ? 'check' : 'loader'} size="sm"
      className={check === 'checking' ? 'motion-safe:animate-spin' : undefined} />
  </span>
}

/** One answer a person gives: a choice for a closed value set, a note behind "Add a note", or text. */
export const RequirementField = ({ requirement, value, onChange, error, check = null }: {
  requirement: Requirement; value: string; onChange: (value: string) => void; error?: string
  check?: RegisterCheck
}) => {
  const { t } = useTranslation('sms')
  const [noting, setNoting] = useState(false)
  const label = smsRequirementLabel(requirement, t)
  const help = smsRequirementHint(requirement, t) || undefined
  if (smsRequirementControl(requirement.key) === 'note') {
    if (!noting && !value) return <div><button type="button" className="admin-button admin-button-secondary"
      onClick={() => setNoting(true)}>{t('addNote')}</button></div>
    return <FormField label={t('noteForReview')} help={t('noteForReviewHelp')} error={error}>
      <Textarea value={value} maxLength={2000} onChange={(event) => onChange(event.target.value)} />
    </FormField>
  }
  if (requirement.type === 'select' && requirement.options.length <= 4) return <div className="grid gap-1.5">
    <ChoiceGroup label={label} options={smsRequirementOptions(requirement, t)} value={value} onChange={onChange} />
    {help && <p className="text-sm text-[color:var(--tx2)]">{help}</p>}
    <SmsError error={error} />
  </div>
  return <FormField label={label} help={help} required={requirement.required} error={error}>
    {requirement.type === 'select' ? <Select required={requirement.required} value={value}
      onChange={(event) => onChange(event.target.value)}>
      <option value="">{t('selectAnswer')}</option>
      {smsRequirementOptions(requirement, t).map((option) => <option key={option.value} value={option.value}>
        {option.label}</option>)}
    </Select> : <div className="relative">
      <Input required={requirement.required} type={requirement.type === 'email' ? 'email' : 'text'}
        className={check ? 'pr-9' : undefined} value={value} onChange={(event) => onChange(event.target.value)} />
      <RegisterMark check={check} />
    </div>}
  </FormField>
}
