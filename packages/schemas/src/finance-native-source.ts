import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import { FinanceNativeIdSchema, FinanceNativeHashSchema, FinanceNativeSequenceSchema,
  FinanceNativeVersionSchema } from './finance-native-ledger.js'

const watermark = z.union([z.literal('0'), FinanceNativeSequenceSchema])
/** Commercial evidence only. Current CRM and file metadata require their own source admission. */
export const FinanceNativeSourceSelectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('document'), ledgerId: FinanceNativeIdSchema,
    documentId: FinanceNativeIdSchema }).strict(),
  z.object({ kind: z.literal('issuer_configuration'), ledgerId: FinanceNativeIdSchema,
    issuerId: FinanceNativeIdSchema, version: FinanceNativeVersionSchema }).strict(),
  z.object({ kind: z.literal('ledger_snapshot'), ledgerId: FinanceNativeIdSchema,
    mode: z.enum(['current', 'historical']), throughSequence: watermark }).strict(),
])
export const FinanceNativeSourceEvidenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('document'), ledgerId: FinanceNativeIdSchema,
    documentId: FinanceNativeIdSchema, documentKind: z.enum(['invoice', 'credit']),
    operationId: FinanceNativeIdSchema, evidenceHash: FinanceNativeHashSchema }).strict(),
  z.object({ kind: z.literal('issuer_configuration'), ledgerId: FinanceNativeIdSchema,
    issuerId: FinanceNativeIdSchema, version: FinanceNativeVersionSchema,
    operationId: FinanceNativeIdSchema, configurationHash: FinanceNativeHashSchema }).strict(),
  z.object({ kind: z.literal('ledger_snapshot'), ledgerId: FinanceNativeIdSchema,
    mode: z.enum(['current', 'historical']), throughSequence: watermark,
    /** Exact boundary event, not a claim that an arbitrary calculated result is complete. */
    boundaryOperationId: FinanceNativeIdSchema.nullable() }).strict(),
])
/** Reference metadata is traceability, never a serialized human authority receipt. */
export const FinanceNativeSourceBindingSchema = z.object({
  organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema,
  sponsorUserId: z.string().min(1), original: AuthorizedActionContextSchema,
  runId: FinanceNativeIdSchema, agentId: FinanceNativeIdSchema, toolId: z.string().min(1),
  destination: z.object({ kind: z.literal('run_context'), channelId: FinanceNativeIdSchema,
    threadId: FinanceNativeIdSchema }).strict(),
}).strict()
export const FinanceNativeSourceSchema = z.object({ contractVersion: z.literal(1),
  admissionId: FinanceNativeIdSchema, binding: FinanceNativeSourceBindingSchema,
  requirement: z.object({ resourceType: z.enum(['finance_invoice', 'finance_credit', 'finance_issuer', 'finance_forecast']),
    action: z.literal('view') }).strict(), evidence: FinanceNativeSourceEvidenceSchema,
}).strict()
export type FinanceNativeSourceSelection = z.infer<typeof FinanceNativeSourceSelectionSchema>
export type FinanceNativeSourceEvidence = z.infer<typeof FinanceNativeSourceEvidenceSchema>
export type FinanceNativeSourceBinding = z.infer<typeof FinanceNativeSourceBindingSchema>
export type FinanceNativeSource = z.infer<typeof FinanceNativeSourceSchema>
