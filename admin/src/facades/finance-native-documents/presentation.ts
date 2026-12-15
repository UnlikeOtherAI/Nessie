import type { FinanceNativeDocument } from '@nessie/schemas'
import type { FinanceTableModel } from '../../lib/interface/catalogue.generated'
import { nativeDocumentDate, nativeDocumentMoney } from './model'
import type { NativeDocumentKind } from './contracts'

export function nativeDocumentsTable(kind: NativeDocumentKind, documents: FinanceNativeDocument[],
  filtered: boolean, locale: string, t: (key: string, options?: Record<string, string>) => string): FinanceTableModel {
  return { title: t(kind + '.inventory'), emptyLabel: t(filtered ? 'empty.filtered' : 'empty.' + kind),
    columns: [{ id: 'document', label: t('document'), numeric: false }, { id: 'date', label: t('documentDate'), numeric: false },
      { id: 'gross', label: t(kind + '.gross'), numeric: true }],
    rows: documents.map(d => ({ id: d.id, openLabel: t('openDocument', { number: d.number }),
      cells: [d.number + '\n' + (d.content.billTo.commercial.legalName?.value ?? t('missingName')),
        nativeDocumentDate(d.issueDate, locale), nativeDocumentMoney({ currency: d.calculation.currency,
          amount: d.calculation.grossAmount }, locale)] })) }
}
