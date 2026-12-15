import { FinanceCashReceiptLegacyDetailSchema, type FinanceCashReceiptDetail } from '@nessie/schemas/finance-cash'
import { FinanceCashError } from './values.js'

function omitPrinted<T extends { merchant?: string | null; vatAmount?: string | null }>(facts: T) {
  const earlier = { ...facts }
  delete earlier.merchant
  delete earlier.vatAmount
  return earlier
}

export function omitPrintedDetails(detail: FinanceCashReceiptDetail): FinanceCashReceiptDetail {
  return { ...omitPrinted(detail), history: detail.history.map(event =>
    event.kind === 'edited' ? { ...event, previous: omitPrinted(event.previous) } : event) }
}

function legacyLines(lines: NonNullable<FinanceCashReceiptDetail['lines']>) {
  const rows = lines.rows.map(({ priceBasis, taxAmount: _taxAmount, ...line }) => {
    if (priceBasis === 'inclusive') throw new FinanceCashError('receipt_upgrade_required')
    return line
  })
  return { total: lines.total, rows }
}

function legacyEvent(event: FinanceCashReceiptDetail['history'][number]) {
  const { revision, recordedAt, kind } = event
  const common = { revision, recordedAt }
  switch (kind) {
    case 'saved': case 'posted': return { ...common, kind }
    case 'edited': return { ...common, kind, previous: event.previous }
    case 'lines': return { ...common, kind, previous: legacyLines(event.previous) }
    case 'matched': return { ...common, kind, movement: event.movement }
    case 'detached': return { ...common, kind, movement: event.movement, reason: event.reason }
    case 'voided': return { ...common, kind, reason: event.reason }
    default: throw new FinanceCashError('receipt_upgrade_required')
  }
}

/** Retained clients decode this response strictly and use one permission for every receipt edit. */
export function legacyReceiptDetail(detail: FinanceCashReceiptDetail) {
  const write = detail.write && (!('post' in detail) || detail.post === true)
    && (!('void' in detail) || detail.void === true)
  const legacy = FinanceCashReceiptLegacyDetailSchema.strip().safeParse({
    ...detail, write, lines: detail.lines ? legacyLines(detail.lines) : undefined,
    history: detail.history.map(legacyEvent),
  })
  if (!legacy.success) throw new FinanceCashError('receipt_upgrade_required')
  return legacy.data
}
