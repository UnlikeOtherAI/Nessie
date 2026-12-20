import { z } from 'zod'
import { FinanceIssuerConfigurationSchema } from '@nessie/schemas'
import { FinanceNativeIssuerSetupSchema,
  type FinanceNativeIssuerState } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_ISSUER_RULESETS } from '@nessie/schemas/finance-native-rules'
import { FINANCE_NATIVE_EU_UK_ISSUER_RULESETS } from '@nessie/schemas/finance-invoicing-jurisdictions'
import type { FinanceEntity } from '../finance-entities/api'
import {
  IssuerAppearanceFieldsSchema,
  buildInvoiceAppearance,
  buildStatutoryDisclosures,
  defaultIssuerAppearanceFields,
  entityPrefillPatch,
} from './appearance-model'

export { entityPrefillPatch } from './appearance-model'

const text = z.string().max(2000)

export const IssuerFormSchema = IssuerAppearanceFieldsSchema.extend({
  legalName: text, address1: text, address2: text, address3: text, address4: text,
  locality: text, region: text, postalCode: text, addressCountry: text,
  country: text, currency: text, rules: z.string().max(40),
  registrations: z.array(z.object({ scheme: text, value: text }).strict()).max(20),
  taxRegistrations: z.array(z.object({ scheme: text, value: text }).strict()).max(20),
  legalForm: text, establishedCountry: text, territory: text, regime: text,
  enterpriseSizeTier: text.default(''), ukVatFxMethod: text.default(''),
  vatStatus: text, vatFrom: text, vatUntil: text, vatEnd: z.enum(['', 'open', 'dated']),
  contact: text, registerEntry: text, ukMethod: text, ukFrom: text, ukUntil: text,
  ukEnd: z.enum(['', 'open', 'dated']),
}).strict()
export type IssuerForm = z.infer<typeof IssuerFormSchema>
export type IssuerField = keyof IssuerForm

const resolveRuleSelection = (state: FinanceNativeIssuerState | null): string => {
  const c = state?.configuration
  if (!c?.ruleset && !c?.retentionPolicy) return ''
  const v2 = FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(item => c?.ruleset?.id === item.reference.id
    && c.ruleset.version === item.reference.version
    && c.retentionPolicy?.id === item.retentionPolicy.id
    && c.retentionPolicy.version === item.retentionPolicy.version)
  if (v2) return `v2:${v2.issuingCountryCode}`
  const v1 = FINANCE_NATIVE_ISSUER_RULESETS.find(item => c?.ruleset?.id === item.reference.id
    && c.ruleset.version === item.reference.version
    && c.retentionPolicy?.id === item.retentionPolicy.id
    && c.retentionPolicy.version === item.retentionPolicy.version)
  if (v1) return v1.issuingCountryCode
  return 'retained'
}

const lookupRuleset = (selection: string) => {
  if (selection.startsWith('v2:')) {
    const cc = selection.slice(3)
    return FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(item => item.issuingCountryCode === cc) ?? null
  }
  return FINANCE_NATIVE_ISSUER_RULESETS.find(item => item.issuingCountryCode === selection) ?? null
}

export const issuerForm = (state: FinanceNativeIssuerState | null): IssuerForm => {
  const c = state?.configuration; const p = state?.commercialProfile; const a = c?.business.postalAddress
  const appearanceFields = defaultIssuerAppearanceFields(
    state?.appearance ?? null,
    p?.czechRegisterEntry ?? state?.appearance?.statutoryDisclosures?.registerEntry ?? null,
  )
  const disclosures = state?.appearance?.statutoryDisclosures ?? p?.statutoryDisclosures
  return {
    ...appearanceFields,
    ...(disclosures?.tradingName ? { tradingName: disclosures.tradingName } : {}),
    ...(disclosures?.placeOfRegistration ? { placeOfRegistration: disclosures.placeOfRegistration } : {}),
    ...(disclosures?.managingDirectors ? { managingDirectors: disclosures.managingDirectors } : {}),
    ...(disclosures?.shareCapital ? { shareCapital: disclosures.shareCapital } : {}),
    ...(disclosures?.taxOffice ? { taxOffice: disclosures.taxOffice } : {}),
    ...(disclosures?.latePaymentTerms ? { latePaymentTerms: disclosures.latePaymentTerms } : {}),
    ...(disclosures?.soleShareholderNotice ? { soleShareholderNotice: disclosures.soleShareholderNotice } : {}),
    ...(disclosures?.smallBusinessExemptionNotice
      ? { smallBusinessExemptionNotice: disclosures.smallBusinessExemptionNotice }
      : {}),
    ...(disclosures?.website ? { website: disclosures.website } : {}),
    ...(disclosures?.phone ? { phone: disclosures.phone } : {}),
    ...(disclosures?.fTaxApproved ? { fTaxApproved: true } : {}),
    ...(disclosures?.inLiquidation ? { inLiquidation: true } : {}),
    legalName: c?.business.legalName ?? '', address1: a?.lines?.[0] ?? '', address2: a?.lines?.[1] ?? '',
    address3: a?.lines?.[2] ?? '', address4: a?.lines?.[3] ?? '', locality: a?.locality ?? '',
    region: a?.region ?? '', postalCode: a?.postalCode ?? '', addressCountry: a?.countryCode ?? '',
    country: c?.issuingCountryCode ?? '', currency: c?.defaultCurrencyCode ?? '',
    rules: resolveRuleSelection(state),
    registrations: structuredClone(c?.business.registrations ?? []),
    taxRegistrations: structuredClone(c?.business.taxRegistrations ?? []),
    legalForm: p?.legalForm ?? '', establishedCountry: p?.issuerEstablishedCountryCode ?? '',
    territory: p?.territory ?? '', regime: p?.regime ?? '', enterpriseSizeTier: p?.enterpriseSizeTier ?? '',
    ukVatFxMethod: p?.ukVatFxMethod ?? '',
    vatStatus: p?.vatStatus ?? '',
    vatFrom: p?.vatStatusValidFrom ?? '', vatUntil: p?.vatStatusValidThrough ?? '',
    vatEnd: p?.vatStatusValidThrough === null ? 'open' : p?.vatStatusValidThrough ? 'dated' : '',
    contact: p?.issuerContact ?? '',
    registerEntry: p?.czechRegisterEntry ?? disclosures?.registerEntry ?? '',
    ukMethod: p?.ukTaxPointBasis?.method ?? '', ukFrom: p?.ukTaxPointBasis?.validFrom ?? '',
    ukUntil: p?.ukTaxPointBasis?.validThrough ?? '',
    ukEnd: p?.ukTaxPointBasis?.validThrough === null ? 'open' : p?.ukTaxPointBasis?.validThrough ? 'dated' : '',
  }
}

export const prefillIssuerFormFromEntity = (
  form: IssuerForm,
  entity: FinanceEntity,
  touched: readonly IssuerField[] = [],
): IssuerForm => {
  const patch = entityPrefillPatch(entity)
  const touchedSet = new Set(touched)
  const next: IssuerForm = { ...form }
  for (const [key, value] of Object.entries(patch) as Array<[keyof typeof patch, unknown]>) {
    if (key === 'registrations' || key === 'taxRegistrations') continue
    const fieldKey = key as IssuerField
    const existing = form[fieldKey]
    if (touchedSet.has(fieldKey) || (typeof existing === 'string' && existing.trim() !== '')) continue
    ;(next as Record<string, unknown>)[fieldKey] = value
  }
  if (!touchedSet.has('registrations') && form.registrations.length === 0 && patch.registrations.length > 0) {
    next.registrations = patch.registrations
  }
  if (!touchedSet.has('taxRegistrations') && form.taxRegistrations.length === 0 && patch.taxRegistrations.length > 0) {
    next.taxRegistrations = patch.taxRegistrations
  }
  return next
}

export type IssuerScope = { organizationId: string; teamId: string; ledgerId: string; issuerId: string }
const present = (value: string) => value === '' ? undefined : value

export const issuerSetup = (scope: IssuerScope, state: FinanceNativeIssuerState | null,
  form: IssuerForm, key: string) => {
  const expectedConfigurationVersion = state?.configuration.reference.configurationVersion ?? 0
  const rule = form.rules && form.rules !== 'retained' ? lookupRuleset(form.rules) : null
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
    territory: form.territory, regime: form.regime, enterpriseSizeTier: form.enterpriseSizeTier,
    ukVatFxMethod: form.ukVatFxMethod,
    vatStatus: form.vatStatus, vatStatusValidFrom: form.vatFrom,
    issuerContact: form.contact, czechRegisterEntry: form.registerEntry }
  for (const [field, value] of Object.entries(fields)) {
    if (value === '') delete profile[field]
    else profile[field] = value
  }
  if (form.registerEntry === '' && state?.commercialProfile?.czechRegisterEntry === null)
    profile.czechRegisterEntry = null
  const disclosures = buildStatutoryDisclosures(form, form.registerEntry)
  if (disclosures) profile.statutoryDisclosures = disclosures
  else delete profile.statutoryDisclosures
  if (!form.vatEnd) delete profile.vatStatusValidThrough
  else profile.vatStatusValidThrough = form.vatEnd === 'open' ? null : form.vatUntil
  // Existing retained evidence may be reused, never fabricated from a checkbox, UUID field or operator identity.
  if (!form.ukMethod) {
    if (state?.commercialProfile?.ukTaxPointBasis === null) profile.ukTaxPointBasis = null
    else delete profile.ukTaxPointBasis
  } else {
    const evidence = state?.commercialProfile?.ukTaxPointBasis?.evidenceReference
    if (!evidence || !form.ukEnd) throw new z.ZodError([{ code: 'custom', path: ['ukMethod'], message: 'Evidence required' }])
    profile.ukTaxPointBasis = { method: form.ukMethod, validFrom: form.ukFrom,
      validThrough: form.ukEnd === 'open' ? null : form.ukUntil, evidenceReference: evidence }
  }
  const appearance = buildInvoiceAppearance(form, form.registerEntry, Boolean(state?.appearance))
  return FinanceNativeIssuerSetupSchema.parse({
    contractVersion: 1, key, ledgerId: scope.ledgerId,
    expectedConfigurationVersion, configuration,
    commercialProfile: Object.keys(profile).length ? profile : null,
    ...(appearance !== undefined ? { appearance } : {}),
  })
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
    enterpriseSizeTier: 'enterpriseSizeTier', ukVatFxMethod: 'ukVatFxMethod',
    vatStatus: 'vatStatus', vatStatusValidFrom: 'vatFrom', vatStatusValidThrough: 'vatUntil',
    issuerContact: 'contact', czechRegisterEntry: 'registerEntry', ukMethod: 'ukMethod',
    registrations: 'registrations', taxRegistrations: 'taxRegistrations', locality: 'locality',
    region: 'region', postalCode: 'postalCode', countryCode: 'addressCountry', lines: 'address1',
    accentColor: 'accentColor', template: 'template', paperSize: 'paperSize', documentLocale: 'documentLocale',
    defaultDueDays: 'defaultDueDays', defaultTerms: 'defaultTerms', headerNote: 'headerNote', footerNote: 'footerNote',
    accountHolder: 'bankAccountHolder', bankName: 'bankName', iban: 'iban', bic: 'bic',
    ukSortCode: 'ukSortCode', ukAccountNumber: 'ukAccountNumber', czAccountNumber: 'czAccountNumber',
    paymentReferencePrefix: 'paymentReferencePrefix', paymentInstructions: 'paymentInstructions',
    tradingName: 'tradingName', placeOfRegistration: 'placeOfRegistration',
    managingDirectors: 'managingDirectors', shareCapital: 'shareCapital', taxOffice: 'taxOffice',
    latePaymentTerms: 'latePaymentTerms', soleShareholderNotice: 'soleShareholderNotice',
    smallBusinessExemptionNotice: 'smallBusinessExemptionNotice', website: 'website', phone: 'phone' }
  if (path.includes('ukTaxPointBasis')) return path.includes('validFrom') ? 'ukFrom'
    : path.includes('validThrough') ? 'ukUntil' : 'ukMethod'
  for (const key of path) {
    const field = fields[String(key)]
    if (field) return field
  }
  return null
}
