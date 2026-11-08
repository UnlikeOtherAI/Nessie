import type { Allocation, Invoice, Supplier, SupplierObligation } from './business-model'
import type { CreditDocument } from './credit-documents'
import type { CashCorrection } from './cash-correction'
import type { FinanceMovement, FinanceSession } from './finance-records'
import { financeMovements, type LedgerAccount, type LedgerStatement, type LedgerTransfer } from './ledger-model'
import { exportReceipt, type ExportReceipt } from './receipt-export'
import { selectFinanceReportSnapshot, type FinanceReportSnapshot } from './report-model'
import type { ReportScope } from './settings-model'
import { receiptsForMovement } from './receipt-model'

export type AccountantHandoff = {
  kind: 'accountant'; version: 1; scope: ReportScope; report: FinanceReportSnapshot
  receipts: ExportReceipt[]; movements: FinanceMovement[]; invoices: Invoice[]; credits: CreditDocument[]
  allocations: Allocation[]; corrections: CashCorrection[]; statements: LedgerStatement[]
  accounts: LedgerAccount[]; transfers: LedgerTransfer[]; suppliers: Supplier[]
  supplierObligations: SupplierObligation[]
  exclusions: { kind: string; id: string; reason: string }[]
}

/** A finite relationship closure over committed records, never a second financial authority. */
export const captureAccountantHandoff = (session: FinanceSession, scope: ReportScope): AccountantHandoff => {
  const { business, ledger, receipts } = session.records
  const inPeriod = (date: string) => date >= scope.from && date <= scope.to
  const allMovements = financeMovements(session, true)
  const report = selectFinanceReportSnapshot(session, scope)
  const movements = new Set(allMovements.filter(row => !row.deleted && inPeriod(row.date)).map(row => row.id))
  report.balances.forEach(row => row.movements.forEach(item => movements.add(item.movementId)))
  const purchases = new Set(Object.values(receipts.byId).filter(row => !['Deleted', 'Duplicate'].includes(row.status)
    && inPeriod(row.values.date)).map(row => row.id))
  const invoices = new Set(Object.values(business.invoices).filter(row => !row.deleted && inPeriod(row.issued))
    .map(row => row.id as string))
  const credits = new Set(Object.values(business.credits).filter(row => inPeriod(row.date)).map(row => row.id))
  const allocations = new Set<string>(), corrections = new Set<string>(), statements = new Set<string>()
  const transfers = new Set<string>()
  const obligations = new Set<string>(Object.values(business.supplierObligations)
    .filter(row => !row.issued || inPeriod(row.issued)).map(row => row.id))
  let previous = -1
  const size = () => movements.size + purchases.size + invoices.size + credits.size + allocations.size
    + corrections.size + statements.size + transfers.size + obligations.size
  while (previous !== size()) {
    previous = size()
    for (const row of Object.values(receipts.byId)) {
      if (row.movementId && movements.has(row.movementId)) purchases.add(row.id)
      if (purchases.has(row.id)) {
        if (row.movementId) movements.add(row.movementId)
        if (row.document?.originalReceiptId) purchases.add(row.document.originalReceiptId)
      }
    }
    for (const row of Object.values(business.credits)) if (credits.has(row.id) || invoices.has(row.invoiceId)) {
      credits.add(row.id); invoices.add(row.invoiceId)
      if (row.source) purchases.add(row.source.receiptId)
    }
    for (const row of Object.values(business.allocations)) if (movements.has(row.movementId)
      || invoices.has(row.recordId) || obligations.has(row.recordId)) {
      allocations.add(row.id); movements.add(row.movementId)
      if (Object.hasOwn(business.invoices, row.recordId)) invoices.add(row.recordId)
      if (Object.hasOwn(business.supplierObligations, row.recordId)) obligations.add(row.recordId)
    }
    for (const row of Object.values(ledger.corrections)) if (inPeriod(row.date)
      || movements.has(row.originalId) || movements.has(row.movementId)) {
      corrections.add(row.id); movements.add(row.originalId); movements.add(row.movementId)
    }
    for (const row of Object.values(ledger.transfers)) if (row.movementIds.some(id => movements.has(id))) {
      transfers.add(row.id); row.movementIds.forEach(id => movements.add(id))
    }
    for (const row of Object.values(business.supplierObligations)) if (obligations.has(row.id)
      && row.originalReceiptId) purchases.add(row.originalReceiptId)
    for (const row of Object.values(ledger.statements)) if (inPeriod(row.date)
      || row.selected.some(id => movements.has(id))
      || Object.values(ledger.statements).some(later => statements.has(later.id)
        && later.accountId === row.accountId && later.date > row.date)) {
      statements.add(row.id)
      // Keep statement facts and current linked records separately.
      row.selected.forEach(id => movements.add(id)); row.snapshot.forEach(item => movements.add(item.id))
    }
  }
  const cash = allMovements.filter(row => movements.has(row.id)).map(row => {
    const receiptIds = receiptsForMovement(session, row.id).map(receipt => receipt.id)
    return { ...row, evidenceId: receiptIds[0], receiptIds }
  })
  const docs = Object.values(receipts.byId).filter(row => purchases.has(row.id))
  const accountIds = new Set(cash.map(row => row.accountId))
  report.balances.forEach(row => accountIds.add(row.accountId))
  const statementRows = Object.values(ledger.statements).filter(row => statements.has(row.id))
  statementRows.forEach(row => accountIds.add(row.accountId))
  const supplierIds = new Set(docs.map(row => row.values.supplierId))
  const obligationRows = Object.values(business.supplierObligations).filter(row => obligations.has(row.id))
  obligationRows.forEach(row => supplierIds.add(row.supplierId))
  const supplierRows: Supplier[] = []
  for (const id of supplierIds) {
    let row: Supplier | undefined = business.suppliers[id]
    while (row && !supplierRows.some(item => item.id === row!.id)) {
      supplierRows.push(row); row = row.mergedInto ? business.suppliers[row.mergedInto] : undefined
    }
  }
  return structuredClone({ kind: 'accountant', version: 1, scope,
    report, receipts: docs.map(exportReceipt), movements: cash, supplierObligations: obligationRows,
    invoices: Object.values(business.invoices).filter(row => invoices.has(row.id)),
    credits: Object.values(business.credits).filter(row => credits.has(row.id)),
    allocations: Object.values(business.allocations).filter(row => allocations.has(row.id)),
    corrections: Object.values(ledger.corrections).filter(row => corrections.has(row.id)),
    statements: statementRows, accounts: Object.values(ledger.accounts).filter(row => accountIds.has(row.id)),
    transfers: Object.values(ledger.transfers).filter(row => transfers.has(row.id)), suppliers: supplierRows,
    exclusions: [
      ...Object.values(receipts.byId).filter(row => inPeriod(row.values.date)
        && ['Deleted', 'Duplicate'].includes(row.status)).map(row => ({ kind: 'receipt', id: row.id, reason: row.status })),
      ...[...movements].filter(id => !cash.some(row => row.id === id))
        .map(id => ({ kind: 'movement', id, reason: 'missing-linked-record' })),
      ...[...accountIds].filter(id => id && !ledger.accounts[id])
        .map(id => ({ kind: 'account', id: id!, reason: 'missing-linked-record' })),
      ...[...purchases].filter(id => !receipts.byId[id])
        .map(id => ({ kind: 'receipt', id, reason: 'missing-linked-record' })),
      ...obligationRows.filter(row => !row.issued)
        .map(row => ({ kind: 'supplier-obligation', id: row.id, reason: 'document-date-unavailable-included' })),
    ],
  })
}

/** CSV uses a typed row plus complete JSON details so nested evidence never disappears. */
export const accountantHandoffRows = (snapshot: AccountantHandoff): [string, string, string, unknown][] => [
  ['scope', '', '', { version: snapshot.version, scope: snapshot.scope }], ['report', '', '', snapshot.report],
  ...snapshot.receipts.map(row => ['receipt', row.id, row.values.reference, row] as [string, string, string, unknown]),
  ...(['movements', 'invoices', 'credits', 'allocations', 'corrections', 'statements', 'accounts', 'transfers',
    'suppliers', 'supplierObligations'] as const).flatMap(kind => snapshot[kind].map(row => [kind, row.id,
    'reference' in row ? row.reference : '', row] as [string, string, string, unknown])),
  ...snapshot.exclusions.map(row => ['exclusion', row.id, '', row] as [string, string, string, unknown]),
]
