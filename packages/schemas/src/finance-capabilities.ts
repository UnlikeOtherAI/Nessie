import { z } from 'zod'
import { FinanceIssuerReadinessSchema, type FinanceIssuerReadiness } from './finance-issuer.js'

/** Operation identifiers, not policy grant strings or UOA roles. None implies another. */
export const FINANCE_CAPABILITY_IDS = [
  'crm_context_read', 'native_draft_read', 'native_draft_write', 'invoice_read', 'invoice_evidence_read',
  'native_issue', 'native_correction', 'external_sales_read', 'external_sales_draft',
  'external_sales_issue', 'external_sales_correction', 'delivery', 'settlement_record', 'payment_execute',
  'receivables_schedule', 'cash_amount_prediction', 'cash_amount_interval',
  'collection_timing_prediction', 'collection_risk_prediction', 'commercial_pipeline',
] as const
export const FinanceCapabilityIdSchema = z.enum(FINANCE_CAPABILITY_IDS)
export type FinanceCapabilityId = z.infer<typeof FinanceCapabilityIdSchema>

/** Codes contain no hidden record names, counts, provider bodies, credentials or role claims. */
export const FinanceCapabilityAvailabilitySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('available') }).strict(),
  z.object({ status: z.literal('unsupported'), reasons: z.array(z.enum([
    'not_implemented', 'provider_operation_unsupported', 'ruleset_unsupported',
    'output_not_supported', 'pipeline_contract_missing',
  ])).nonempty() }).strict(),
  z.object({ status: z.literal('unconfigured'), reasons: z.array(z.enum([
    'issuer_not_configured', 'crm_not_configured', 'provider_not_bound', 'ruleset_not_configured',
    'retention_not_configured', 'currency_not_configured',
  ])).nonempty() }).strict(),
  z.object({ status: z.literal('denied'), reasons: z.array(z.enum([
    'policy_denied', 'selected_team_denied', 'rollout_denied', 'source_denied', 'training_scope_denied',
  ])).nonempty() }).strict(),
  z.object({ status: z.literal('unavailable'), reasons: z.array(z.enum([
    'capability_disabled', 'authorization_unavailable', 'source_unavailable', 'source_stale', 'coverage_incomplete',
    'ruleset_not_established', 'correction_path_not_ready', 'recovery_not_ready', 'model_not_admitted',
    'disclosure_unrepresentable', 'parser_budget_unknown',
  ])).nonempty() }).strict(),
])
export type FinanceCapabilityAvailability = z.infer<typeof FinanceCapabilityAvailabilitySchema>

/** A successful empty population is complete_zero only with proved coverage; capability readiness is not data. */
export const FinanceDataStateSchema = z.enum([
  'complete', 'complete_zero', 'partial', 'stale', 'unavailable', 'denied', 'unconfigured', 'unsupported',
])
export type FinanceDataState = z.infer<typeof FinanceDataStateSchema>

export const FinanceCashAmountHorizonSchema = z.enum(['7d', '30d', '90d'])
export type FinanceCashAmountHorizon = z.infer<typeof FinanceCashAmountHorizonSchema>
export const FINANCE_CASH_AMOUNT_HORIZON_HOURS = Object.freeze({ '7d': 168, '30d': 720, '90d': 2160 } as const)

const Availability = FinanceCapabilityAvailabilitySchema
const CashAmountOutputs = z.object({ pointAmount: Availability, amountInterval: Availability }).strict()
const Capabilities = z.object({
  crm_context_read: Availability, native_draft_read: Availability, native_draft_write: Availability,
  invoice_read: Availability, invoice_evidence_read: Availability,
  native_issue: Availability, native_correction: Availability,
  external_sales_read: Availability, external_sales_draft: Availability,
  external_sales_issue: Availability, external_sales_correction: Availability,
  delivery: Availability, settlement_record: Availability, payment_execute: Availability,
  receivables_schedule: Availability, cash_amount_prediction: Availability, cash_amount_interval: Availability,
  collection_timing_prediction: Availability, collection_risk_prediction: Availability,
  commercial_pipeline: Availability,
}).strict()

/** Ephemeral server observation for the current selected team/viewer; not a reusable authorization receipt. */
export const FinanceCapabilityManifestSchema = z.object({
  schemaVersion: z.literal(1), organizationId: z.string().uuid(), teamId: z.string().uuid(),
  evaluatedAt: z.string().datetime(), issuerReadiness: FinanceIssuerReadinessSchema,
  // Supported product correction path, independent of this caller's correction permission.
  nativeCorrectionReadiness: z.enum(['ready', 'unavailable']),
  cashAmountHorizons: z.object({ '7d': CashAmountOutputs, '30d': CashAmountOutputs, '90d': CashAmountOutputs }).strict(),
  capabilities: Capabilities,
}).strict().superRefine((manifest, context) => {
  if (manifest.issuerReadiness.status !== 'ready') {
    for (const key of ['native_issue', 'native_correction'] as const) {
      if (manifest.capabilities[key].status === 'available') context.addIssue({
        code: z.ZodIssueCode.custom, path: ['capabilities', key], message: 'Issuer configuration is not ready',
      })
    }
  }
  for (const key of ['native_issue', 'native_correction'] as const) {
    if (manifest.capabilities[key].status === 'available' && manifest.nativeCorrectionReadiness !== 'ready') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['capabilities', key],
        message: 'Native correction path is not ready' })
    }
  }
  const horizons = Object.values(manifest.cashAmountHorizons)
  for (const [capability, output] of [
    ['cash_amount_prediction', 'pointAmount'], ['cash_amount_interval', 'amountInterval'],
  ] as const) {
    if ((manifest.capabilities[capability].status === 'available') !== horizons.some(h => h[output].status === 'available')) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['capabilities', capability],
        message: 'Cash amount availability must match independently admitted horizons' })
    }
  }
  for (const horizon of FinanceCashAmountHorizonSchema.options) {
    const outputs = manifest.cashAmountHorizons[horizon]
    if (outputs.amountInterval.status === 'available' && outputs.pointAmount.status !== 'available') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['cashAmountHorizons', horizon, 'amountInterval'],
        message: 'An amount interval requires the admitted point amount for this horizon' })
    }
  }
})
export type FinanceCapabilityManifest = z.infer<typeof FinanceCapabilityManifestSchema>

/** Conservative starting inventory. Callers may replace individual read/draft states only after canonical admission. */
export const createFinanceFoundationManifest = (input: {
  organizationId: string; teamId: string; evaluatedAt: string; issuerReadiness: FinanceIssuerReadiness
}): FinanceCapabilityManifest => {
  const unsupported = { status: 'unsupported', reasons: ['not_implemented'] } as const
  const capabilities = Object.fromEntries(FINANCE_CAPABILITY_IDS.map(id => [id, unsupported]))
  const withheld = { status: 'unavailable', reasons: ['model_not_admitted'] } as const
  const outputs = { pointAmount: withheld, amountInterval: withheld }
  return FinanceCapabilityManifestSchema.parse({ schemaVersion: 1, ...input,
    nativeCorrectionReadiness: 'unavailable', cashAmountHorizons: { '7d': outputs, '30d': outputs, '90d': outputs },
    capabilities: {
      ...capabilities,
      native_issue: { status: 'unavailable', reasons: ['ruleset_not_established', 'correction_path_not_ready'] },
      native_correction: { status: 'unavailable', reasons: ['ruleset_not_established', 'correction_path_not_ready'] },
      cash_amount_prediction: { status: 'unavailable', reasons: ['model_not_admitted'] },
      cash_amount_interval: { status: 'unavailable', reasons: ['model_not_admitted'] },
      collection_timing_prediction: { status: 'unsupported', reasons: ['output_not_supported'] },
      collection_risk_prediction: { status: 'unsupported', reasons: ['output_not_supported'] },
      commercial_pipeline: { status: 'unsupported', reasons: ['pipeline_contract_missing'] },
    } })
}

/** Exact operation lookup. No inheritance from invoice, settlement or cash-amount grants. */
export const isFinanceCapabilityAvailable = (
  manifest: FinanceCapabilityManifest, capability: FinanceCapabilityId,
): boolean =>
  FinanceCapabilityManifestSchema.parse(manifest).capabilities[capability].status === 'available'

/** Point and interval grants apply only to the exact elapsed-duration horizon admitted by W10. */
export const isFinanceCashAmountAvailable = (
  manifest: FinanceCapabilityManifest, horizon: FinanceCashAmountHorizon, output: 'pointAmount' | 'amountInterval',
): boolean => FinanceCapabilityManifestSchema.parse(manifest).cashAmountHorizons[horizon][output].status === 'available'

/**
 * Finance has no document-specific basis type in the existing sink. A canonical reader must establish an
 * exact supported authority mapping; a team-only stamp cannot represent a narrower document entitlement.
 */
export const FinanceSourceDisclosureSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('representable'), basisScopes: z.array(z.object({
    scopeType: z.enum(['user', 'channel', 'team', 'project', 'organization', 'agent']),
    scopeId: z.string().min(1).max(500),
  }).strict()).nonempty() }).strict(),
  z.object({ status: z.literal('unavailable'), reason: z.literal('disclosure_unrepresentable') }).strict(),
])
export type FinanceSourceDisclosure = z.infer<typeof FinanceSourceDisclosureSchema>

/** The sink's existing addAll interface is reused without importing the worker into schemas. */
export const recordFinanceSourceDisclosure = (
  disclosure: FinanceSourceDisclosure,
  sink: { addAll: (scopes: readonly { scopeType: string; scopeId: string }[]) => void },
): boolean => {
  const source = FinanceSourceDisclosureSchema.parse(disclosure)
  if (source.status === 'unavailable') return false
  sink.addAll(source.basisScopes)
  return true
}
