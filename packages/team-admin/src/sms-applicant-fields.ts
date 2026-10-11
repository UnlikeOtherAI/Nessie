import { z } from 'zod'

/**
 * The structural facts Nessie answers provider questions from instead of asking a person.
 * `operator` is whether the applying organisation is the one that owns the provider account
 * (`NESSIE_SMS_OPERATOR_ORGANIZATION_ID`); every other organisation is a customer of that operator.
 */
export type SmsApplicant = { operator: boolean; registeredCountry: string }

export const smsApplicant = (input: { operatorOrganizationId?: string | null; organizationId: string;
  businessDetails: unknown }): SmsApplicant => {
  const details = z.record(z.unknown()).safeParse(input.businessDetails)
  const country = details.success ? details.data.country : undefined
  return { operator: Boolean(input.operatorOrganizationId) && input.operatorOrganizationId === input.organizationId,
    registeredCountry: typeof country === 'string' && /^[A-Z]{2}$/.test(country) ? country : '' }
}

// Values are the ones Twilio's regulation metadata enumerates for these machine keys (GB mobile business,
// checked 11 October 2026). A null answer means the fact it depends on is still missing.
const registrationAuthorities: Record<string, string> = { GB: 'UK:CRN', US: 'US:EIN', CA: 'CA:CBN', AU: 'AU:ACN' }
const derivations: Record<string, (applicant: SmsApplicant) => string | null> = {
  // The operator uses its own numbers; a customer's number is placed in the operator's product and sub-assigned.
  business_identity: ({ operator }) => operator ? 'DIRECT_CUSTOMER' : 'INDEPENDENT_SOFTWARE_VENDOR',
  is_subassigned: ({ operator }) => operator ? 'NO' : 'YES',
  business_registration_identifier: ({ registeredCountry }) => registeredCountry
    ? registrationAuthorities[registeredCountry] ?? 'OTHER' : null,
}
/** Fields Nessie never requires, whatever the regulation lists. */
const optionalFields = new Set(['comments'])

export const smsInternalField = (key: string): boolean => Object.hasOwn(derivations, key)
export const smsOptionalField = (key: string): boolean => optionalFields.has(key)
export const smsDerivedValue = (key: string, applicant: SmsApplicant): string | null =>
  derivations[key]?.(applicant) ?? null

/**
 * Twilio publishes several closed value sets with `constraint: null`, stating the accepted values only in the
 * field's description ("Choose one of the following values: [YES, NO]"). Only that documented form, with
 * machine tokens, is read; any other description stays a hint.
 */
const enumerated = /following values\s*:\s*\[?\s*([A-Z0-9_:]+(?:\s*,\s*[A-Z0-9_:]+)+)\s*\]?/
export const smsDescribedOptions = (description: string): string[] => {
  const match = enumerated.exec(description)
  return match?.[1] ? [...new Set(match[1].split(',').map((value) => value.trim()))] : []
}
