import type { TFunction } from 'i18next'
import type { SmsApplication } from './contracts'

type Requirement = SmsApplication['requirements'][number]
const labels = new Set(['business_name', 'business_id', 'business_registration_number',
  'business_registration_identifier', 'business_website', 'first_name', 'last_name', 'phone_number', 'email', 'address_sids'])
export const smsRequirementLabel = (field: { key: string; label: string }, t: TFunction<'sms'>) =>
  labels.has(field.key) ? t(`requirementLabels.${field.key}`)
    : field.label === 'Business verification document' ? t('businessVerificationDocument') : field.label
export const smsRequirementHint = (field: { key: string; hint: string }, t: TFunction<'sms'>) =>
  field.key === 'phone_number' ? t('representativePhoneHelp')
    : field.key === 'business_registration_identifier' ? t('registrationCountryHelp') : field.hint
export const smsRequirementOptions = (field: Requirement, t: TFunction<'sms'>) => field.options.map((option) => ({
  ...option, label: field.key === 'business_registration_identifier' && option.value === 'OTHER'
    ? t('anotherCountry') : option.label,
}))
