import type { FileService } from '@nessie/runtime'
import { z } from 'zod'
import { FinanceDraftContentSchema, FinanceNativeCalculationSchema, FinanceNativeSeriesSchema } from '@nessie/schemas'
import { FinanceNativeInvoiceCommitSchema, FinanceNativeIssuerStateSchema } from '@nessie/schemas/finance-native-operations'
import type { CrmProfileDeps } from '../comms/crm-records/access.js'
import type { FinanceNativeRuntime } from '../finance-native-access.js'

/** Trusted application composition only. Never parse services or authority from a transport DTO. */
export type FinanceNativeIssueRuntime = { crm?: CrmProfileDeps; files?: FileService; authority?: FinanceNativeRuntime }
export const FINANCE_NATIVE_ISSUE_BLOCKERS = Object.freeze([
  'actual_correction_service_required', 'legal_lifecycle_admission_required',
  'durable_retention_admission_required', 'source_commit_fence_required',
  'policy_commit_fence_required', 'protected_artifact_admission_required',
] as const)
export const FinanceNativeIssuePreparationSchema = z.object({
  kind: z.literal('reviewed_saved_intent'), command: FinanceNativeInvoiceCommitSchema,
  inputHash: z.string().regex(/^[a-f0-9]{64}$/),
  draft: FinanceDraftContentSchema, calculation: FinanceNativeCalculationSchema,
  issuer: FinanceNativeIssuerStateSchema, series: FinanceNativeSeriesSchema,
  countryEvaluation: z.literal('requires_native_operation'),
  issueReadiness: z.literal('unavailable'), customerAvailability: z.literal('not_evidenced'),
  blockers: z.tuple([z.literal(FINANCE_NATIVE_ISSUE_BLOCKERS[0]), z.literal(FINANCE_NATIVE_ISSUE_BLOCKERS[1]),
    z.literal(FINANCE_NATIVE_ISSUE_BLOCKERS[2]), z.literal(FINANCE_NATIVE_ISSUE_BLOCKERS[3]),
    z.literal(FINANCE_NATIVE_ISSUE_BLOCKERS[4]), z.literal(FINANCE_NATIVE_ISSUE_BLOCKERS[5])]),
}).strict()
export type FinanceNativeIssuePreparation = z.infer<typeof FinanceNativeIssuePreparationSchema>
