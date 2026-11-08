import assert from 'node:assert/strict'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { captureFinanceExport, financeExportText,
  selectedFinanceExport } from '../src/components/features/finance/agent-export-model'
import { defaultExportDraft, withAgent } from '../src/components/features/finance/agent-model'
import { selectFinanceReportScope } from '../src/components/features/finance/settings-model'
import { captureAccountantHandoff } from '../src/components/features/finance/accountant-handoff'
import { selectFinanceReportSnapshot } from '../src/components/features/finance/report-model'
import { commitCreditDocument, prepareCreditDocument } from '../src/components/features/finance/credit-documents'
import { setBusinessField } from '../src/components/features/finance/business-record'

const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, epoch: 0,
  menuScreen: 'overview', records: initialFinanceRecords() })
const file = (session: FinanceSession, scope = 'Accountant handoff', format = 'JSON') => {
  const result = captureFinanceExport(withAgent(session, { exportDraft: {
    ...defaultExportDraft(), scope, format } }))
  assert.equal(result.ok, true)
  return selectedFinanceExport(result.session)!
}

test('handoff joins differently named cash and receipt IDs, allocations, credits and original documents', async () => {
  let session = initial()
  session.records.receipts.byId.office!.movementId = 'different-cash-id'
  session.records.movements['different-cash-id'] = { id: 'different-cash-id', payee: 'OfficeLab', reference: 'BANK-123',
    date: '2026-11-02', account: 'Main account', accountId: 'main', currency: 'GBP', amount: '-120.00',
    category: 'Office supplies', kind: 'expense' }
  for (const [id, value] of Object.entries({ input_1023: '120.00', input_1024: 'Returned work',
    'credit-tax-reviewed': 'true', 'credit-net': '100.00', 'credit-tax': '20.00', 'credit-source': 'office' })) {
    session = setBusinessField(session, 'invoice_credit', id, value) ?? {
      ...session, fields: { ...session.fields, [`invoice_credit:${id}`]: value } }
  }
  session = commitCreditDocument(session, prepareCreditDocument(session, session.records.business.invoices.inv014,
    12000, 'Returned work'))
  assert.equal(session.records.business.error, undefined)
  const exported = file(session), data = JSON.parse(await exported.blob!.text())
  assert.equal(data.kind, 'accountant')
  assert.equal(data.receipts.find((row: { id: string }) => row.id === 'office').movementId, 'different-cash-id')
  assert.equal(data.movements.find((row: { id: string }) => row.id === 'different-cash-id').reference, 'BANK-123')
  assert.equal(data.credits[0].original.reference, 'INV-014')
  assert.deepEqual(data.credits[0].lines, [{ originalLineId: 'design', netMinor: -10000, taxMinor: -2000 }])
  assert.ok(data.allocations.some((row: { recordId: string }) => row.recordId === 'inv014'))
  assert.ok(data.invoices.some((row: { id: string }) => row.id === 'inv014'))
  assert.ok(data.statements.some((row: { id: string }) => row.id === 'statement-october'))
  assert.ok(data.accounts.some((row: { id: string }) => row.id === 'main'))
  const before = await exported.blob!.text()
  session.records.receipts.byId.office!.values.reference = 'Later edit'
  session.records.business.invoices.inv014.notes = 'Later invoice edit'
  assert.equal(financeExportText(exported), before)
})

test('handoff closure carries cross-period transfers and correction originals without changing cash-basis totals', () => {
  const session = initial(), scope = { ...selectFinanceReportScope(session), from: '2026-11-01', to: '2026-11-30' }
  session.records.movements.correction = { id: 'correction', payee: 'Correction', date: '2026-11-05',
    reference: 'CORRECTION', account: 'Main account', accountId: 'main', currency: 'GBP', amount: '20.00',
    category: 'Office supplies', kind: 'adjustment', correctionOf: 'office' }
  session.records.ledger.corrections.correction = { id: 'correction', originalId: 'office',
    original: { ...session.records.movements.correction, id: 'office', amount: '-120.00', kind: 'expense' },
    previousTotal: '120.00', correctedTotal: '100.00', date: '2026-11-05', reason: 'Reviewed total', movementId: 'correction' }
  const data = captureAccountantHandoff(session, scope)
  assert.equal(data.corrections[0]!.originalId, 'office')
  assert.ok(data.movements.some(row => row.id === 'office'))
  assert.ok(data.transfers.some(row => row.id === 'transfer-october'))
  for (const id of data.transfers[0]!.movementIds) assert.ok(data.movements.some(row => row.id === id))
  const adjustment = data.report.sources.find(row => row.movementId === 'correction')!
  assert.equal(adjustment.correctionOf, 'office'); assert.equal(adjustment.exclusion, 'adjustment')
  assert.deepEqual(data.report.totals, selectFinanceReportSnapshot(session, scope).totals)
})

test('All columns receipt CSV retains credit meaning, source metadata and complete nested facts without bytes', async () => {
  const session = initial(), receipt = session.records.receipts.byId.harbour!
  receipt.values.type = 'Credit note'; receipt.values.tags = 'Reviewed, November'; receipt.values.due = '2026-11-30'
  receipt.values.taxTreatment = '5%'; receipt.values.reference = '=SUM(1,2)'
  receipt.sources[0]!.blob = new Blob(['actual original'])
  const exported = file(session, 'Ready receipts matching this filter', 'CSV')
  const csv = await exported.blob!.text()
  assert.match(csv, /"type","documentSign","due","tags","taxTreatment","supplierId","movementId","filename"/)
  assert.match(csv, /"Credit note","-1"/); assert.match(csv, /'\=SUM\(1,2\)/)
  assert.match(csv, /Reviewed, November/); assert.match(csv, /harbour\.pdf/)
  assert.doesNotMatch(csv, /actual original|\[object Blob\]/)
  assert.equal(exported.snapshot.kind, 'receipts')
  if (exported.snapshot.kind === 'receipts') assert.ok(!('blob' in exported.snapshot.rows[0]!.sources[0]!))
})
