import { z } from 'zod'
import { FinanceDraftContentSchema, FinanceDraftPreviewSchema, FinanceIssuerConfigurationSchema,
  FinanceIssuerReferenceSchema } from '@nessie/schemas'

export const FINANCE_NATIVE_RENDER_VERSION = 'finance-native-document-v1' as const
export const FINANCE_NATIVE_RENDER_LIMITS = Object.freeze({
  inputBytes: 4 * 1024 * 1024, outputBytes: 16 * 1024 * 1024, pages: 250,
})
const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + 'T00:00:00.000Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
})
const Text = z.string().min(1).max(500)
const Identity = z.object({ documentId: z.string().uuid(), documentVersion: z.number().int().positive().safe(),
  number: Text, issueDate: DateOnly }).strict()
const Original = Identity.extend({ issuer: FinanceIssuerReferenceSchema,
  accepted: FinanceDraftPreviewSchema }).strict()
const Correction = z.object({ original: Original, reason: z.string().min(1).max(2000),
  lines: z.array(z.object({ creditLineId: Text, originalLineId: Text }).strict()).min(1).max(1000) }).strict()

/** Composition of frozen domain evidence, never a writable invoice or identity store. */
export const FinanceNativeRenderInputSchema = z.object({
  renderVersion: z.literal(FINANCE_NATIVE_RENDER_VERSION),
  locale: z.enum(['en-GB', 'cs-CZ']),
  document: Identity.extend({ kind: z.enum(['invoice', 'credit_note']), supplyDate: DateOnly,
    taxPointDate: DateOnly.nullable() }).strict(),
  content: FinanceDraftContentSchema,
  accepted: FinanceDraftPreviewSchema,
  issuer: FinanceIssuerConfigurationSchema,
  // Country-rule wording/classification is accepted evidence, never inferred by this renderer.
  acceptedText: z.object({ title: Text.nullable(), statements: z.array(Text).max(20) }).strict(),
  correction: Correction.nullable(),
}).strict()
export type FinanceNativeRenderInput = z.infer<typeof FinanceNativeRenderInputSchema>

export type FinanceNativeRenderErrorCode = 'invalid_input' | 'unsupported_version' | 'scope_mismatch'
  | 'inconsistent_snapshot' | 'unsupported_glyph' | 'font_unavailable' | 'render_limit_exceeded' | 'pdf_failed'
export class FinanceNativeRenderError extends Error {
  readonly retryable: boolean
  constructor(readonly code: FinanceNativeRenderErrorCode) {
    super(code)
    this.name = 'FinanceNativeRenderError'
    this.retryable = code === 'font_unavailable' || code === 'pdf_failed'
  }
}
export type FinanceNativeRenderedBytes = { bytes: Buffer; sha256: string }
export type FinanceNativePrintable = FinanceNativeRenderedBytes & { contentType: 'text/html; charset=utf-8' }
export type FinanceNativeRenderedDocument = {
  renderVersion: typeof FINANCE_NATIVE_RENDER_VERSION
  inputHash: string
  documentId: string
  documentVersion: number
  printable: FinanceNativePrintable
  pdf: FinanceNativeRenderedBytes & { contentType: 'application/pdf'; pageCount: number }
}
