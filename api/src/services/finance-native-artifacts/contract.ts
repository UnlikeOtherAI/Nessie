import { z } from 'zod'
import { FinanceDraftEvidenceSourceSchema, FinanceNativeIdSchema, FinanceNativeHashSchema } from '@nessie/schemas'
import { FinanceInvoiceLocaleSchema, type FinanceInvoiceLocale } from '@nessie/schemas/finance-invoice-appearance'
import { FinanceNativeRenderInputSchema } from '../finance-native-render/contract.js'

export const FinanceNativeArtifactPrepareSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  documentId: FinanceNativeIdSchema, kind: z.enum(['invoice', 'credit']), locale: FinanceInvoiceLocaleSchema.optional(),
  format: z.enum(['pdf', 'html']) }).strict()
export const FinanceNativeArtifactReadSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  documentId: FinanceNativeIdSchema, artifactId: FinanceNativeIdSchema,
  kind: z.enum(['invoice', 'credit']), format: z.enum(['pdf', 'html']),
  disposition: z.enum(['download', 'preview']).default('download') }).strict()
export const FinanceNativeArtifactFilePinSchema = z.object({ attachmentId: FinanceNativeIdSchema,
  source: FinanceDraftEvidenceSourceSchema, storageKey: z.string().min(1).max(2048),
  sizeBytes: z.string().regex(/^(0|[1-9][0-9]*)$/) }).strict()
export const FinanceNativeArtifactInputSchema = z.object({ render: FinanceNativeRenderInputSchema,
  files: z.array(FinanceNativeArtifactFilePinSchema).max(40) }).strict()
// Retain this saved-source decoder when adding future templates; bytes do not depend on a current renderer.
export const FinanceNativeArtifactStoredInputSchema = FinanceNativeArtifactInputSchema.extend({
  render: FinanceNativeRenderInputSchema.extend({ renderVersion: z.string().min(1).max(100) }).strict(),
}).strict()
export type FinanceNativeArtifactStoredInput = z.infer<typeof FinanceNativeArtifactStoredInputSchema>
export type FinanceNativeArtifactInput = z.infer<typeof FinanceNativeArtifactInputSchema>
export type FinanceNativeArtifactPrepare = z.input<typeof FinanceNativeArtifactPrepareSchema>
export type FinanceNativeArtifactRead = z.input<typeof FinanceNativeArtifactReadSchema>
export type FinanceNativeArtifactFormat = 'pdf' | 'html'
export type FinanceNativeArtifactFailure = 'invalid_request' | 'not_found' | 'source_unavailable'
  | 'input_collision' | 'render_failed' | 'storage_unavailable' | 'integrity_failed' | 'range_not_satisfiable'
export class FinanceNativeArtifactError extends Error {
  constructor(readonly code: FinanceNativeArtifactFailure, cause?: unknown) {
    super('FINANCE_NATIVE_ARTIFACT_' + code.toUpperCase(), { cause }); this.name = 'FinanceNativeArtifactError'
  }
}
export const refuseArtifact = (code: FinanceNativeArtifactFailure): never => {
  throw new FinanceNativeArtifactError(code)
}
export const parseArtifact = <S extends z.ZodTypeAny>(schema: S, raw: unknown): z.output<S> => {
  const result = schema.safeParse(raw)
  return result.success ? result.data : refuseArtifact('invalid_request')
}
export type ArtifactRow = { id: string; ledgerId: string; documentId: string; documentVersion: number;
  renderVersion: string; locale: FinanceInvoiceLocale; inputHash: string; input: unknown }
export type ArtifactOutputRow = { artifactId: string; format: FinanceNativeArtifactFormat; attachmentId: string;
  sha256: string; byteLength: number; pageCount: number | null }
export const FinanceNativeArtifactReceiptSchema = z.object({ artifactId: FinanceNativeIdSchema,
  documentId: FinanceNativeIdSchema, documentVersion: z.literal(1), renderVersion: z.string().min(1).max(100),
  inputHash: FinanceNativeHashSchema, format: z.enum(['pdf', 'html']), sha256: FinanceNativeHashSchema,
  byteLength: z.number().int().positive().max(16 * 1024 * 1024),
  customerAvailability: z.literal('not_asserted') }).strict()
