import type { SmsApplication, SmsBusiness } from './contracts'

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
