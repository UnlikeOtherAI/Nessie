import type { SmsApplication, SmsBusiness, SmsRegisterMatch } from './contracts'

const businessFacts = (business: SmsBusiness): Record<string, string> => ({
  business_name: business.name, business_registration_number: business.registration,
  business_id: business.registration, business_website: business.website, email: business.email,
})

/**
 * What this business already told Nessie for a provider key: the latest answer in any of its applications,
 * in any country, else its saved business details. Undefined when there is nothing to offer.
 */
export const smsRequirementPrefill = (key: string, input: {
  business: SmsBusiness; applications: SmsApplication[]; applicationId: string
}): string | undefined => {
  const answered = input.applications
    .filter((row) => row.businessId === input.business.id && row.id !== input.applicationId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map((row) => row.fields[key]?.trim()).find(Boolean)
  return answered || businessFacts(input.business)[key]?.trim() || undefined
}

/** Provider keys that ask the business's legal form; the choice among their values follows the register's. */
const legalFormKeys = new Set(['business_type', 'business_entity_type'])
// The provider spellings of each form, most specific first; matching is on machine values, never on words.
const legalFormValues: Record<NonNullable<SmsRegisterMatch['legalForm']>, string[]> = {
  company: ['COMPANY', 'LIMITED_COMPANY', 'PRIVATE_COMPANY', 'CORPORATION', 'LIMITED_LIABILITY_CORPORATION'],
  partnership: ['PARTNERSHIP', 'LIMITED_PARTNERSHIP'],
  sole_trader: ['SOLE_TRADER', 'SOLE_PROPRIETOR', 'SOLE_PROPRIETORSHIP'],
}

/** The value of a legal-form choice that the register's legal form decides; undefined when it decides none. */
export const smsRegisterLegalFormChoice = (requirement: SmsApplication['requirements'][number],
  legalForm: SmsRegisterMatch['legalForm']): string | undefined => {
  if (!legalForm || requirement.type !== 'select' || !legalFormKeys.has(requirement.key)) return undefined
  const offered = new Set(requirement.options.map((option) => option.value))
  return legalFormValues[legalForm].find((value) => offered.has(value))
}
