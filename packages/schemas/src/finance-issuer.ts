import { z } from 'zod'

const Id = z.string().uuid()
const Text = z.string().trim().min(1).max(500)
const Identifier = z.string().min(1).max(500).refine(value => value.trim() === value, 'Noncanonical identifier')
const Version = z.number().int().positive().safe()
const CountryCode = z.string().regex(/^[A-Z]{2}$/)
const CurrencyCode = z.string().regex(/^[A-Z]{3}$/)

/** References identify product data; they never establish current membership or permission. */
export const FinancePolicyReferenceSchema = z.object({ id: Identifier, version: Identifier }).strict().readonly()
export type FinancePolicyReference = z.infer<typeof FinancePolicyReferenceSchema>

export const FinanceIssuerReferenceSchema = z.object({
  organizationId: Id, teamId: Id, issuerId: Id, configurationVersion: Version,
}).strict().readonly()
export type FinanceIssuerReference = z.infer<typeof FinanceIssuerReferenceSchema>

const Address = z.object({
  lines: z.array(Text).min(1).max(4).optional(), locality: Text.optional(),
  region: Text.optional(), postalCode: Text.optional(), countryCode: CountryCode.optional(),
}).strict()
const Registration = z.object({ scheme: Text, value: Text }).strict()

/** Team-owned commercial configuration. No UOA team label, operator profile or CRM party copy. */
export const FinanceIssuerConfigurationSchema = z.object({
  schemaVersion: z.literal(1),
  reference: FinanceIssuerReferenceSchema,
  business: z.object({
    legalName: Text.optional(), postalAddress: Address.optional(),
    registrations: z.array(Registration).max(20), taxRegistrations: z.array(Registration).max(20),
  }).strict(),
  issuingCountryCode: CountryCode.nullable(),
  // A candidate default only. The supported ruleset and money catalogue must admit actual amounts.
  defaultCurrencyCode: CurrencyCode.nullable(),
  ruleset: FinancePolicyReferenceSchema.nullable(),
  retentionPolicy: FinancePolicyReferenceSchema.nullable(),
}).strict()
export type FinanceIssuerConfiguration = z.infer<typeof FinanceIssuerConfigurationSchema>

export const FinanceIssuerRulesetSchema = z.object({
  reference: FinancePolicyReferenceSchema, issuingCountryCode: CountryCode,
  supportedCurrencyCodes: z.array(CurrencyCode).min(1).max(200),
  taxPolicy: FinancePolicyReferenceSchema, roundingPolicy: FinancePolicyReferenceSchema,
  numberingPolicy: FinancePolicyReferenceSchema, correctionPolicy: FinancePolicyReferenceSchema,
  retentionPolicy: FinancePolicyReferenceSchema,
  requiredIssuerFields: z.array(z.enum(['legal_name', 'postal_address', 'registration', 'tax_registration'])).min(1),
}).strict().readonly()
export type FinanceIssuerRuleset = z.infer<typeof FinanceIssuerRulesetSchema>

/** No jurisdiction/currency decision or legal ruleset has been established for the foundation. */
export const FINANCE_SUPPORTED_ISSUER_RULESETS: readonly FinanceIssuerRuleset[] = Object.freeze([])

export const FinanceIssuerReadinessReasonSchema = z.enum([
  'issuer_not_configured', 'issuing_country_missing', 'default_currency_missing',
  'ruleset_not_configured', 'ruleset_unsupported', 'ruleset_country_mismatch',
  'currency_unsupported', 'retention_not_configured', 'retention_policy_mismatch', 'issuer_fields_incomplete',
])
export type FinanceIssuerReadinessReason = z.infer<typeof FinanceIssuerReadinessReasonSchema>
export const FinanceIssuerReadinessSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ready'), reasons: z.tuple([]) }).strict(),
  z.object({ status: z.literal('unconfigured'), reasons: z.array(FinanceIssuerReadinessReasonSchema).nonempty() }).strict(),
  z.object({ status: z.literal('unsupported'), reasons: z.array(FinanceIssuerReadinessReasonSchema).nonempty() }).strict(),
])
export type FinanceIssuerReadiness = z.infer<typeof FinanceIssuerReadinessSchema>

const samePolicy = (a: FinancePolicyReference, b: FinancePolicyReference): boolean =>
  a.id === b.id && a.version === b.version

/** Configuration readiness only; never a grant, legal validation or admission to issue. */
export const evaluateFinanceIssuerReadiness = (
  configuration: FinanceIssuerConfiguration | null,
  supportedRulesets: readonly FinanceIssuerRuleset[] = FINANCE_SUPPORTED_ISSUER_RULESETS,
): FinanceIssuerReadiness => {
  if (!configuration) return { status: 'unconfigured', reasons: ['issuer_not_configured'] }
  const config = FinanceIssuerConfigurationSchema.parse(configuration)
  const reasons: FinanceIssuerReadinessReason[] = []
  if (!config.issuingCountryCode) reasons.push('issuing_country_missing')
  if (!config.defaultCurrencyCode) reasons.push('default_currency_missing')
  if (!config.ruleset) reasons.push('ruleset_not_configured')
  if (!config.retentionPolicy) reasons.push('retention_not_configured')
  const rules = supportedRulesets.map(rule => FinanceIssuerRulesetSchema.parse(rule))
    .find(rule => config.ruleset && samePolicy(rule.reference, config.ruleset))
  if (config.ruleset && !rules) reasons.push('ruleset_unsupported')
  if (rules) {
    if (config.issuingCountryCode && config.issuingCountryCode !== rules.issuingCountryCode) {
      reasons.push('ruleset_country_mismatch')
    }
    if (config.defaultCurrencyCode && !rules.supportedCurrencyCodes.includes(config.defaultCurrencyCode)) {
      reasons.push('currency_unsupported')
    }
    if (config.retentionPolicy && !samePolicy(config.retentionPolicy, rules.retentionPolicy)) {
      reasons.push('retention_policy_mismatch')
    }
    const business = config.business
    const fields = {
      legal_name: Boolean(business.legalName),
      postal_address: Boolean(business.postalAddress?.lines?.length && business.postalAddress.countryCode),
      registration: business.registrations.length > 0,
      tax_registration: business.taxRegistrations.length > 0,
    }
    if (rules.requiredIssuerFields.some(field => !fields[field])) reasons.push('issuer_fields_incomplete')
  }
  if (reasons.length === 0) return { status: 'ready', reasons: [] }
  const unsupported = reasons.some(reason => ['ruleset_unsupported', 'ruleset_country_mismatch',
    'currency_unsupported', 'retention_policy_mismatch'].includes(reason))
  return FinanceIssuerReadinessSchema.parse({ status: unsupported ? 'unsupported' : 'unconfigured', reasons })
}

/** One immutable economic writer namespace; Apps credential IDs and display names are excluded. */
export const FinanceLedgerReferenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('native'), organizationId: Id, teamId: Id, ledgerId: Id }).strict(),
  z.object({ kind: z.literal('provider'), organizationId: Id, teamId: Id, provider: Identifier,
    authorityBindingId: Id, externalOrganizationId: Identifier }).strict(),
]).readonly()
export type FinanceLedgerReference = z.infer<typeof FinanceLedgerReferenceSchema>

/** Pin beside the document's immutable economic debtor reference, separately from its display association. */
export const FinanceEconomicAuthoritySchema = z.object({
  issuer: FinanceIssuerReferenceSchema, ledger: FinanceLedgerReferenceSchema,
}).strict().superRefine((value, context) => {
  if (value.issuer.organizationId !== value.ledger.organizationId || value.issuer.teamId !== value.ledger.teamId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['ledger'], message: 'Economic authority scope mismatch' })
  }
}).readonly()
export type FinanceEconomicAuthority = z.infer<typeof FinanceEconomicAuthoritySchema>

/** Configuration revisions may differ; the stable issuer and canonical ledger must still match. */
export const hasSameFinanceEconomicAuthority = (a: FinanceEconomicAuthority, b: FinanceEconomicAuthority): boolean => {
  const left = FinanceEconomicAuthoritySchema.parse(a)
  const right = FinanceEconomicAuthoritySchema.parse(b)
  if (left.issuer.organizationId !== right.issuer.organizationId || left.issuer.teamId !== right.issuer.teamId
    || left.issuer.issuerId !== right.issuer.issuerId || left.ledger.kind !== right.ledger.kind) return false
  if (left.ledger.kind === 'native' && right.ledger.kind === 'native') return left.ledger.ledgerId === right.ledger.ledgerId
  return left.ledger.kind === 'provider' && right.ledger.kind === 'provider'
    && left.ledger.provider === right.ledger.provider
    && left.ledger.authorityBindingId === right.ledger.authorityBindingId
    && left.ledger.externalOrganizationId === right.ledger.externalOrganizationId
}
