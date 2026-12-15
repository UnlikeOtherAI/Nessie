import { z } from 'zod'
import { FinanceIssuerConfigurationSchema } from '@nessie/schemas'
import { FinanceNativeIssuerSetupSchema,
  type FinanceNativeIssuerState } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_ISSUER_RULESETS } from '@nessie/schemas/finance-native-rules'

const text = z.string().max(2000)
export const IssuerFormSchema = z.object({
  legalName: text, address1: text, address2: text, address3: text, address4: text,
  locality: text, region: text, postalCode: text, addressCountry: text,
  country: text, currency: text, rules: z.enum(['', 'GB', 'CZ', 'retained']),
  registrations: z.array(z.object({ scheme: text, value: text }).strict()).max(20),
  taxRegistrations: z.array(z.object({ scheme: text, value: text }).strict()).max(20),
  legalForm: text, establishedCountry: text, territory: text, regime: text,
  vatStatus: text, vatFrom: text, vatUntil: text, vatEnd: z.enum(['', 'open', 'dated']),
  contact: text, registerEntry: text, ukMethod: text, ukFrom: text, ukUntil: text,
  ukEnd: z.enum(['', 'open', 'dated']),
}).strict()
export type IssuerForm = z.infer<typeof IssuerFormSchema>
export type IssuerField = keyof IssuerForm
export const issuerForm = (state: FinanceNativeIssuerState | null): IssuerForm => {
  const c = state?.configuration; const p = state?.commercialProfile; const a = c?.business.postalAddress
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(item => c?.ruleset?.id === item.reference.id
    && c.ruleset.version === item.reference.version && c.retentionPolicy?.id === item.retentionPolicy.id
    && c.retentionPolicy.version === item.retentionPolicy.version)
  return { legalName: c?.business.legalName ?? '', address1: a?.lines?.[0] ?? '', address2: a?.lines?.[1] ?? '',
    address3: a?.lines?.[2] ?? '', address4: a?.lines?.[3] ?? '', locality: a?.locality ?? '',
    region: a?.region ?? '', postalCode: a?.postalCode ?? '', addressCountry: a?.countryCode ?? '',
    country: c?.issuingCountryCode ?? '', currency: c?.defaultCurrencyCode ?? '',
    rules: rule ? rule.issuingCountryCode as 'GB' | 'CZ' : c?.ruleset || c?.retentionPolicy ? 'retained' : '',
    registrations: structuredClone(c?.business.registrations ?? []),
    taxRegistrations: structuredClone(c?.business.taxRegistrations ?? []),
    legalForm: p?.legalForm ?? '', establishedCountry: p?.issuerEstablishedCountryCode ?? '',
    territory: p?.territory ?? '', regime: p?.regime ?? '', vatStatus: p?.vatStatus ?? '',
    vatFrom: p?.vatStatusValidFrom ?? '', vatUntil: p?.vatStatusValidThrough ?? '',
    vatEnd: p?.vatStatusValidThrough === null ? 'open' : p?.vatStatusValidThrough ? 'dated' : '',
    contact: p?.issuerContact ?? '', registerEntry: p?.czechRegisterEntry ?? '',
    ukMethod: p?.ukTaxPointBasis?.method ?? '', ukFrom: p?.ukTaxPointBasis?.validFrom ?? '',
    ukUntil: p?.ukTaxPointBasis?.validThrough ?? '',
    ukEnd: p?.ukTaxPointBasis?.validThrough === null ? 'open' : p?.ukTaxPointBasis?.validThrough ? 'dated' : '',
  }
}
export type IssuerScope = { organizationId: string; teamId: string; ledgerId: string; issuerId: string }
const present = (value: string) => value === '' ? undefined : value
export const issuerSetup = (scope: IssuerScope, state: FinanceNativeIssuerState | null,
  form: IssuerForm, key: string) => {
  const expectedConfigurationVersion = state?.configuration.reference.configurationVersion ?? 0
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(item => item.issuingCountryCode === form.rules)
  const lines = [form.address1, form.address2, form.address3, form.address4].filter(value => value !== '')
  const address = Object.fromEntries(Object.entries({ lines: lines.length ? lines : undefined,
    locality: present(form.locality), region: present(form.region), postalCode: present(form.postalCode),
    countryCode: present(form.addressCountry) }).filter(([, value]) => value !== undefined))
  const configuration = FinanceIssuerConfigurationSchema.parse({ schemaVersion: 1,
    reference: { organizationId: scope.organizationId, teamId: scope.teamId, issuerId: scope.issuerId,
      configurationVersion: expectedConfigurationVersion + 1 },
    business: { ...(form.legalName !== '' ? { legalName: form.legalName } : {}),
      ...(Object.keys(address).length ? { postalAddress: address } : {}),
      registrations: form.registrations, taxRegistrations: form.taxRegistrations },
    issuingCountryCode: form.country || null, defaultCurrencyCode: form.currency || null,
    ruleset: form.rules === 'retained' ? state?.configuration.ruleset : rule?.reference ?? null,
    retentionPolicy: form.rules === 'retained' ? state?.configuration.retentionPolicy : rule?.retentionPolicy ?? null,
  })
  const profile: Record<string, unknown> = { ...state?.commercialProfile }
  const fields = { legalForm: form.legalForm, issuerEstablishedCountryCode: form.establishedCountry,
    territory: form.territory, regime: form.regime, vatStatus: form.vatStatus, vatStatusValidFrom: form.vatFrom,
    issuerContact: form.contact, czechRegisterEntry: form.registerEntry }
  for (const [field, value] of Object.entries(fields)) {
    if (value === '') delete profile[field]
    else profile[field] = value
  }
  if (form.registerEntry === '' && state?.commercialProfile?.czechRegisterEntry === null)
    profile.czechRegisterEntry = null
  if (!form.vatEnd) delete profile.vatStatusValidThrough
  else profile.vatStatusValidThrough = form.vatEnd === 'open' ? null : form.vatUntil
  // Existing retained evidence may be reused, never fabricated from a checkbox, UUID field or operator identity.
  if (!form.ukMethod) {
    if (state?.commercialProfile?.ukTaxPointBasis === null) profile.ukTaxPointBasis = null
    else delete profile.ukTaxPointBasis
  }
  else {
    const evidence = state?.commercialProfile?.ukTaxPointBasis?.evidenceReference
    if (!evidence || !form.ukEnd) throw new z.ZodError([{ code: 'custom', path: ['ukMethod'], message: 'Evidence required' }])
    profile.ukTaxPointBasis = { method: form.ukMethod, validFrom: form.ukFrom,
      validThrough: form.ukEnd === 'open' ? null : form.ukUntil, evidenceReference: evidence }
  }
  return FinanceNativeIssuerSetupSchema.parse({ contractVersion: 1, key, ledgerId: scope.ledgerId,
    expectedConfigurationVersion, configuration,
    commercialProfile: Object.keys(profile).length ? profile : null })
}
export const rebaseIssuerForm = (current: FinanceNativeIssuerState | null, form: IssuerForm,
  touched: IssuerField[]): IssuerForm => {
  const rebased = issuerForm(current)
  for (const field of touched) Object.assign(rebased, { [field]: structuredClone(form[field]) })
  return rebased
}
export const issuerFieldForIssue = (path: PropertyKey[]): IssuerField | null => {
  const fields: Record<string, IssuerField> = { legalName: 'legalName', issuingCountryCode: 'country',
    defaultCurrencyCode: 'currency', ruleset: 'rules', retentionPolicy: 'rules',
    legalForm: 'legalForm', issuerEstablishedCountryCode: 'establishedCountry', territory: 'territory', regime: 'regime',
    vatStatus: 'vatStatus', vatStatusValidFrom: 'vatFrom', vatStatusValidThrough: 'vatUntil',
    issuerContact: 'contact', czechRegisterEntry: 'registerEntry', ukMethod: 'ukMethod',
    registrations: 'registrations', taxRegistrations: 'taxRegistrations', locality: 'locality',
    region: 'region', postalCode: 'postalCode', countryCode: 'addressCountry', lines: 'address1' }
  if (path.includes('ukTaxPointBasis')) return path.includes('validFrom') ? 'ukFrom'
    : path.includes('validThrough') ? 'ukUntil' : 'ukMethod'
  for (const key of path) {
    const field = fields[String(key)]
    if (field) return field
  }
  return null
}
