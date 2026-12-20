import { z } from 'zod'
import { FinanceNativeDateSchema, FinanceNativeHashSchema, FinanceNativeIdSchema,
  FinanceNativeSequenceSchema, FinanceNativeTimeSchema } from '@nessie/schemas'
import { FinanceNativeCreditPrepareSchema, FinanceNativeInvoicePrepareSchema,
  FinanceNativeLegalSourceSchema, FinanceNativeLegalStatementSchema, FinanceNativeLegalTargetSchema } from
  '@nessie/schemas/finance-native-legal'
import { EuUkCountryCodeSchema } from '@nessie/schemas/finance-entities'
import { FinanceInvoiceLocaleSchema } from '@nessie/schemas/finance-invoice-appearance'

const documentTarget = FinanceNativeLegalTargetSchema.options[0]
const legalRecord = z.object({ sequence: FinanceNativeSequenceSchema, id: FinanceNativeIdSchema,
  operationId: FinanceNativeIdSchema, revision: z.number().int().positive(),
  statement: FinanceNativeLegalStatementSchema, source: FinanceNativeLegalSourceSchema,
  knownAt: FinanceNativeTimeSchema, effectiveAt: FinanceNativeTimeSchema }).strict()
export const NativePreparationArtifactSchema = z.object({ artifactId: FinanceNativeIdSchema,
  documentId: FinanceNativeIdSchema, documentVersion: z.literal(1), renderVersion: z.string().min(1).max(100),
  inputHash: FinanceNativeHashSchema, format: z.enum(['pdf', 'html']), sha256: FinanceNativeHashSchema,
  byteLength: z.number().int().positive().max(16 * 1024 * 1024), customerAvailability: z.literal('not_asserted') }).strict()
export const NativePreparationSchema = z.object({
  preparation: z.object({ target: documentTarget, operationId: FinanceNativeIdSchema,
    inputHash: FinanceNativeHashSchema }).strict(),
  preparedCommand: z.union([FinanceNativeInvoicePrepareSchema, FinanceNativeCreditPrepareSchema]),
  economicDebtorHash: FinanceNativeHashSchema, number: z.string().min(1),
  issueDate: FinanceNativeDateSchema, issuingCountryCode: EuUkCountryCodeSchema,
  documentLocale: FinanceInvoiceLocaleSchema.optional(),
  responsibilityReference: FinanceNativeIdSchema.nullable(),
  responsibleSubject: z.string().min(1).max(500),
  artifacts: z.array(NativePreparationArtifactSchema),
  state: z.object({ target: documentTarget, preparationOperationId: FinanceNativeIdSchema,
    lifecycle: z.enum(['issued', 'prepared', 'availability_outcome_unknown', 'recorded_issue_awaiting_finalization']),
    legalSequence: z.union([FinanceNativeSequenceSchema, z.literal('0')]),
    records: z.array(legalRecord), preparationRecords: z.array(legalRecord),
    responsibilities: z.object({ status: z.enum(['missing', 'recorded']), transactionRecordId: FinanceNativeIdSchema.nullable(),
      accountingRecordId: FinanceNativeIdSchema.nullable() }).strict(),
    customerAvailability: z.object({ recordIds: z.array(FinanceNativeIdSchema) }),
  }),
}).strict()
export const NativePreparationPageSchema = z.object({
  preparations: z.array(z.object({ documentId: FinanceNativeIdSchema, number: z.string().min(1),
    state: z.enum(['prepared', 'issued']) }).strict()).max(100),
  nextCursor: z.string().min(1).max(4096).nullable(),
}).strict()
export type NativePreparation = z.infer<typeof NativePreparationSchema>
export type NativePreparationArtifact = z.infer<typeof NativePreparationArtifactSchema>
export type NativePreparationListItem = z.infer<typeof NativePreparationPageSchema>['preparations'][number]
