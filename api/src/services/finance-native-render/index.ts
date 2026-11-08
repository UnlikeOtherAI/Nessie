import { canonicalExecutorJson } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION, FinanceNativeRenderInputSchema, FinanceNativeRenderError,
  type FinanceNativeRenderInput, type FinanceNativeRenderedDocument } from './contract.js'
import { financeNativeRenderLayout } from './source.js'
import { financeRenderBlocks } from './content.js'
import { financeNativePrintable, financeRenderSha256 } from './printable.js'

export { FINANCE_NATIVE_RENDER_VERSION, FINANCE_NATIVE_RENDER_LIMITS, FinanceNativeRenderError,
  FinanceNativeRenderInputSchema } from './contract.js'
export type { FinanceNativeRenderInput, FinanceNativeRenderErrorCode, FinanceNativeRenderedBytes,
  FinanceNativePrintable, FinanceNativeRenderedDocument } from './contract.js'

function prepare(raw: FinanceNativeRenderInput) {
  const input = financeNativeRenderLayout(raw)
  const blocks = financeRenderBlocks(input)
  return { input, blocks, result: {
    renderVersion: FINANCE_NATIVE_RENDER_VERSION,
    inputHash: financeRenderSha256(FINANCE_NATIVE_RENDER_VERSION + '\n'
      + canonicalExecutorJson(FinanceNativeRenderInputSchema.parse(raw))),
    documentId: input.document.documentId, documentVersion: input.document.documentVersion,
    printable: financeNativePrintable(input, blocks),
  } }
}

/** Printable output remains usable when PDF dependencies/assets are unavailable. Never a new issuance. */
export function renderFinanceNativePrintable(raw: FinanceNativeRenderInput): Omit<FinanceNativeRenderedDocument, 'pdf'> {
  return prepare(raw).result
}

/** Receipt storage, current-actor authorization and byte delivery belong to the caller. No effects here. */
export async function renderFinanceNativeDocument(
  raw: FinanceNativeRenderInput,
): Promise<FinanceNativeRenderedDocument> {
  const { input, blocks, result } = prepare(raw)
  try {
    const { financeNativePdf } = await import('./pdf.js')
    return { ...result, pdf: await financeNativePdf(input, blocks) }
  } catch (error) {
    if (error instanceof FinanceNativeRenderError) throw error
    throw new FinanceNativeRenderError('pdf_failed')
  }
}

export { financeNativeRenderLayout } from './source.js'
