import { canonicalExecutorJson } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION, FinanceNativeRenderInputSchema, FinanceNativeRenderError,
  type FinanceNativeRenderAssets, type FinanceNativeRenderInput,
  type FinanceNativeRenderLayout, type FinanceNativeRenderedDocument } from './contract.js'
import { financeNativeRenderLayout } from './source.js'
import { readFinanceNativeRenderLayout } from './validate.js'
import { financeRenderBlocks } from './content.js'
import { financeNativePrintable, financeRenderSha256 } from './printable.js'

export { FINANCE_NATIVE_RENDER_VERSION, FINANCE_NATIVE_RENDER_LIMITS, FinanceNativeRenderError,
  FinanceNativeRenderInputSchema } from './contract.js'
export type { FinanceNativeRenderInput, FinanceNativeRenderAssets, FinanceNativeRenderErrorCode,
  FinanceNativeRenderedBytes, FinanceNativePrintable, FinanceNativeRenderedDocument } from './contract.js'
export { canonicalizeAndInspectInvoiceLogoBytes, inspectInvoiceLogoBytes, loadVerifiedInvoiceLogoBytes,
  FinanceInvoiceLogoError, type ValidatedLogoBytes } from './logo.js'

function prepare(raw: FinanceNativeRenderInput, assets?: FinanceNativeRenderAssets) {
  const input = financeNativeRenderLayout(raw)
  const blocks = financeRenderBlocks(input, { sampleWatermark: assets?.sampleWatermark })
  return { input, blocks, result: {
    renderVersion: FINANCE_NATIVE_RENDER_VERSION,
    inputHash: financeRenderSha256(FINANCE_NATIVE_RENDER_VERSION + '\n'
      + canonicalExecutorJson(FinanceNativeRenderInputSchema.parse(raw))),
    documentId: input.document.documentId, documentVersion: input.document.documentVersion,
    printable: financeNativePrintable(input, blocks, assets),
  } }
}

/** Printable output remains usable when PDF dependencies/assets are unavailable. Never a new issuance. */
export function renderFinanceNativePrintable(
  raw: FinanceNativeRenderInput,
  assets?: FinanceNativeRenderAssets,
): Omit<FinanceNativeRenderedDocument, 'pdf'> {
  return prepare(raw, assets).result
}

/** Receipt storage, current-actor authorization and byte delivery belong to the caller. No effects here. */
export async function renderFinanceNativeDocument(
  raw: FinanceNativeRenderInput,
  assets?: FinanceNativeRenderAssets,
): Promise<FinanceNativeRenderedDocument> {
  const { input, blocks, result } = prepare(raw, assets)
  try {
    const { financeNativePdf } = await import('./pdf.js')
    return { ...result, pdf: await financeNativePdf(input, blocks, assets) }
  } catch (error) {
    if (error instanceof FinanceNativeRenderError) throw error
    throw new FinanceNativeRenderError('pdf_failed')
  }
}

/**
 * Render a watermarked preview sample PDF/HTML directly from a validated layout
 * (used by Finance Settings → Invoice appearance preview; never issues a legal document).
 */
export async function renderFinanceInvoiceSamplePreview(
  rawLayout: FinanceNativeRenderLayout,
  assets?: FinanceNativeRenderAssets,
): Promise<FinanceNativeRenderedDocument> {
  const input = readFinanceNativeRenderLayout(rawLayout)
  const previewAssets: FinanceNativeRenderAssets = { ...assets, sampleWatermark: true }
  const blocks = financeRenderBlocks(input, { sampleWatermark: true })
  const printable = financeNativePrintable(input, blocks, previewAssets)
  try {
    const { financeNativePdf } = await import('./pdf.js')
    const pdf = await financeNativePdf(input, blocks, previewAssets)
    return {
      renderVersion: FINANCE_NATIVE_RENDER_VERSION,
      inputHash: financeRenderSha256(FINANCE_NATIVE_RENDER_VERSION + '\nSAMPLE\n' + canonicalExecutorJson(input)),
      documentId: input.document.documentId,
      documentVersion: input.document.documentVersion,
      printable,
      pdf,
    }
  } catch (error) {
    if (error instanceof FinanceNativeRenderError) throw error
    throw new FinanceNativeRenderError('pdf_failed')
  }
}

export { financeNativeRenderLayout } from './source.js'
