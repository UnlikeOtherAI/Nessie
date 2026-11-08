import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import { FinanceNativeIdSchema, FinanceNativeHashSchema, FinanceNativeSequenceSchema,
  FinanceNativeVersionSchema, FinanceNativeActionSchema, FinanceNativeReceiptSchema } from './finance-native-ledger.js'

/** Original action requirements are independent; a committed effect adds no view prerequisite. */
export const financeNativeOperationRequirement = (action: z.infer<typeof FinanceNativeActionSchema>) => {
  const requirements = {
    'issuer.configure': { resourceType: 'finance_issuer', action: 'admin' },
    'series.create': { resourceType: 'finance_issuer', action: 'admin' },
    'invoice.issue': { resourceType: 'finance_invoice', action: 'create' },
    'credit.issue': { resourceType: 'finance_credit', action: 'create' },
    'settlement.record': { resourceType: 'finance_settlement', action: 'create' },
    'allocation.create': { resourceType: 'finance_settlement', action: 'link' },
    'allocation.reverse': { resourceType: 'finance_settlement', action: 'revoke' },
    'refund.record': { resourceType: 'finance_settlement', action: 'create' },
    'association.remap': { resourceType: 'finance_invoice', action: 'assign' },
    'invoice.prepare': { resourceType: 'finance_invoice', action: 'create' },
    'credit.prepare': { resourceType: 'finance_credit', action: 'create' },
    'invoice.availability.record': { resourceType: 'finance_invoice', action: 'create' },
    'credit.availability.record': { resourceType: 'finance_credit', action: 'create' },
    'invoice.responsibility.record': { resourceType: 'finance_invoice', action: 'create' },
    'credit.responsibility.record': { resourceType: 'finance_credit', action: 'create' },
    'invoice.retention.extend': { resourceType: 'finance_invoice', action: 'create' },
    'credit.retention.extend': { resourceType: 'finance_credit', action: 'create' },
    'dispute.record': { resourceType: 'finance_invoice', action: 'edit' },
    'dispute.resolve': { resourceType: 'finance_invoice', action: 'edit' },
  } as const
  return { ...requirements[action] }
}
const operationSelection = z.object({ kind: z.literal('operation_receipt'), ledgerId: FinanceNativeIdSchema,
  key: FinanceNativeIdSchema, action: FinanceNativeActionSchema,
  access: z.enum(['original_action', 'view']) }).strict()
const watermark = z.union([z.literal('0'), FinanceNativeSequenceSchema])
/** Commercial evidence only. Current CRM and file metadata require their own source admission. */
export const FinanceNativeSourceSelectionSchema = z.discriminatedUnion('kind', [
  operationSelection,
  z.object({ kind: z.literal('document'), ledgerId: FinanceNativeIdSchema,
    documentId: FinanceNativeIdSchema }).strict(),
  z.object({ kind: z.literal('issuer_configuration'), ledgerId: FinanceNativeIdSchema,
    issuerId: FinanceNativeIdSchema, version: FinanceNativeVersionSchema }).strict(),
  z.object({ kind: z.literal('ledger_snapshot'), ledgerId: FinanceNativeIdSchema,
    mode: z.enum(['current', 'historical']), throughSequence: watermark }).strict(),
])
export const FinanceNativeSourceEvidenceSchema = z.discriminatedUnion('kind', [
  operationSelection.extend({ receipt: FinanceNativeReceiptSchema }).strict(),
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
  requirement: z.object({ resourceType: z.enum(['finance_invoice', 'finance_credit', 'finance_issuer', 'finance_forecast', 'finance_settlement']),
    action: z.enum(['view', 'admin', 'create', 'assign', 'edit', 'link', 'revoke']) }).strict(), evidence: FinanceNativeSourceEvidenceSchema,
}).strict().superRefine((value, ctx) => {
  if (value.evidence.kind !== 'operation_receipt') return
  const evidence = value.evidence, receipt = evidence.receipt
  const original = financeNativeOperationRequirement(evidence.action)
  const action = evidence.access === 'view' ? 'view' : original.action
  if (receipt.ledgerId !== evidence.ledgerId || receipt.key !== evidence.key || receipt.action !== evidence.action
    || value.requirement.resourceType !== original.resourceType || value.requirement.action !== action)
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Exact operation source mismatch' })
})
export type FinanceNativeSourceSelection = z.infer<typeof FinanceNativeSourceSelectionSchema>
export type FinanceNativeSourceEvidence = z.infer<typeof FinanceNativeSourceEvidenceSchema>
export type FinanceNativeSourceBinding = z.infer<typeof FinanceNativeSourceBindingSchema>
export type FinanceNativeSource = z.infer<typeof FinanceNativeSourceSchema>
