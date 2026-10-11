import type { TFunction } from 'i18next'
import type { SmsApplication } from './contracts'

type Requirement = SmsApplication['requirements'][number]
type DocumentType = Requirement['documentTypes'][number]

/**
 * How Nessie presents a provider machine key it knows. `registeredCountry` asks for the business's registered
 * country, from which the server answers the registration-authority key; `note` is an optional note behind
 * "Add a note". A known key never shows the provider's own hint.
 */
type KnownKey = { hint?: 'representativePhoneHelp'; control?: 'registeredCountry' | 'note' }
const knownKeys: Record<string, KnownKey> = {
  business_name: {}, business_id: {}, business_registration_number: {}, business_website: {},
  first_name: {}, last_name: {}, email: {}, address_sids: {},
  phone_number: { hint: 'representativePhoneHelp' },
  business_registration_identifier: { control: 'registeredCountry' },
  comments: { control: 'note' },
}
/** Provider document types with Nessie's own name; any other type keeps the provider's friendly name. */
const knownDocumentTypes = new Set(['address', 'business_address', 'government_issued_document', 'passport',
  'utility_bill', 'power_of_attorney', 'business_registration'])

/** `business_registration_number` → "Business registration number"; `SOLE_PROPRIETOR` → "Sole proprietor". */
export const smsMachineLabel = (key: string): string => {
  const words = key.replace(/[_-]+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export const smsRequirementControl = (key: string) => knownKeys[key]?.control ?? null

export const smsRequirementLabel = (field: { key: string }, t: TFunction<'sms'>): string =>
  t(`requirementLabels.${field.key}`, { defaultValue: smsMachineLabel(field.key) })

export const smsRequirementHint = (field: { key: string; hint: string }, t: TFunction<'sms'>): string => {
  const known = knownKeys[field.key]
  if (!known) return field.hint
  return known.hint ? t(known.hint) : ''
}

export const smsRequirementOptions = (field: Requirement, t: TFunction<'sms'>) => field.options.map((option) => ({
  value: option.value, label: t(`requirementOptions.${option.value}`, { defaultValue: smsMachineLabel(option.value) }),
}))

export const smsDocumentTypeName = (type: Pick<DocumentType, 'value' | 'label'>, t: TFunction<'sms'>): string =>
  knownDocumentTypes.has(type.value) ? t(`documentTypes.${type.value}`) : type.label

/**
 * A document slot is named for what proves it: its accepted type, or its accepted types as one choice
 * ("Government-issued ID or Passport"), never the provider's requirement name.
 */
export const smsDocumentLabel = (requirement: Requirement, t: TFunction<'sms'>, locale?: string): string =>
  new Intl.ListFormat(locale, { type: 'disjunction' })
    .format(requirement.documentTypes.map((type) => smsDocumentTypeName(type, t)))

/** What the person sees and answers; internal keys are Nessie's answers, never shown. */
export const smsVisibleRequirements = (application: Pick<SmsApplication, 'requirements'>,
  fields: Record<string, string>) => application.requirements.filter((requirement) => !requirement.internal
  && (!requirement.when || fields[requirement.when.key] === requirement.when.equals))

/** The registration-authority answer depends on the registered country, so that is what is asked instead. */
export const smsNeedsRegisteredCountry = (application: Pick<SmsApplication, 'requirements'>) =>
  application.requirements.some((requirement) => smsRequirementControl(requirement.key) === 'registeredCountry')
