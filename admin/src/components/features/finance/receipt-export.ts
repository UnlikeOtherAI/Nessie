import type { ReceiptRecord, ReceiptSource } from './receipt-model'

export type ExportReceipt = Omit<ReceiptRecord, 'sources'> & {
  filename?: string; documentSign: 1 | -1; sourceBytes: 'not-included'; sources: Omit<ReceiptSource, 'blob'>[]
}
/** Original bytes stay in the existing source viewer; structured exports retain every source identity. */
export const exportReceipt = (receipt: ReceiptRecord): ExportReceipt => ({
  ...structuredClone({ ...receipt, sources: [] }),
  documentSign: receipt.values.type === 'Credit note' ? -1 : 1, sourceBytes: 'not-included',
  filename: receipt.sources.find(source => source.id === receipt.sourceId)?.filename,
  sources: receipt.sources.map(({ blob: _blob, ...source }) => structuredClone(source)),
})
