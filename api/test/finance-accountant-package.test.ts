import assert from 'node:assert/strict'
import test from 'node:test'
import AdmZip from 'adm-zip'
import { AccountantPackageModelSchema, accountantPeriod, previousAccountantMonth, internalAccountantPackage, effectiveAccountantModels }
  from '@nessie/schemas/finance-cash-reports'
import { emptyEvidence } from '../src/services/finance-accountant-package/evidence.js'
import { renderAccountantPackage } from '../src/services/finance-accountant-package/archive.js'

test('periods, field lists, file names and effective versions constrain the package', () => {
  assert.deepEqual(accountantPeriod('2024-02'), { since: '2024-02-01', until: '2024-02-29' })
  assert.equal(previousAccountantMonth('2026-01-01'), '2025-12')
  assert.throws(() => accountantPeriod('2026-02-10'))
  const p = internalAccountantPackage.parts[0]!
  for (const change of [{ filename: '../secret.csv' }, { filename: 'manifest.json', format: 'json' },
    { format: 'xml' }, { fields: ['storageKey'] }, { fields: ['id', 'id'] }])
    assert.equal(AccountantPackageModelSchema.safeParse({ ...internalAccountantPackage,
      parts: [{ ...p, ...change }] }).success, false)
  assert.equal(AccountantPackageModelSchema.safeParse({ ...internalAccountantPackage, parts: [p, p] }).success, false)
  assert.equal(AccountantPackageModelSchema.safeParse({ ...internalAccountantPackage, effectiveFrom: '2026-01',
    effectiveUntil: '2025-12' }).success, false)
})

test('a second model selects fields and formats, and distinguishes missing, unsupported and conditional evidence', async () => {
  const model = AccountantPackageModelSchema.parse({ ...internalAccountantPackage, id: 'fixture', originals: false,
    parts: [{ source: 'receipts', fields: ['number', 'amount'], filename: 'purchase-register.csv', format: 'csv' }],
    requirements: [{ id: 'number', source: 'receipts', field: 'number' },
      { id: 'tax-point', source: 'receipts', field: 'taxPointDate' }],
    accountantReview: [{ id: 'example', appliesWhen: 'Accountant requests a reconciliation',
      records: 'Review the reconciliation separately.', authorityUrl: 'https://example.org' }],
  })
  const data = emptyEvidence({ organizationId: 'org', teamId: 'team' }, accountantPeriod('2026-01'), new Date(), 'UTC')
  data.rows.receipts.push({ id: 'one', number: null, amount: '-104.50', filename: 'private.pdf' })
  const zip = new AdmZip(await renderAccountantPackage(model, data, () => assert.fail('Originals disabled')))
  assert.deepEqual(zip.getEntries().map(entry => entry.entryName).sort(), ['manifest.json', 'purchase-register.csv'])
  assert.equal(zip.readAsText('purchase-register.csv'), '\ufeffnumber,amount\r\n"","-104.50"\r\n')
  const manifest = JSON.parse(zip.readAsText('manifest.json'))
  assert.deepEqual(manifest.knownGaps.map((g: { reason: string }) => g.reason), ['missing_value', 'field_not_recorded'])
  assert.deepEqual(manifest.accountantReview, model.accountantReview)
})

test('French working papers preserve payment dates and reversals for in-month invoices', async () => {
  const model = effectiveAccountantModels('2026-11').find(p => p.country === 'FR')!
  const data = emptyEvidence({ organizationId: 'org', teamId: 'team' }, accountantPeriod('2026-11'), new Date(), 'UTC')
  const allocations = [
    { source: { kind: 'settlement', settlementId: 'first' }, effectiveDate: '2026-11-10', paymentDate: '2026-11-04',
      money: { currency: 'EUR', amount: '15.00' }, paymentReference: 'statement-4', reversedOn: '2026-11-24' },
    { source: { kind: 'settlement', settlementId: 'second' }, effectiveDate: '2026-11-24', paymentDate: '2026-11-22',
      money: { currency: 'EUR', amount: '25.00' }, paymentReference: 'statement-22', reversedOn: null },
  ]
  data.rows.invoices.push({ id: 'inv', issueDate: '2026-11-01', payments: '25.00', allocations, supplyKind: 'services' })
  const zip = new AdmZip(await renderAccountantPackage(model, data, () => assert.fail('No source originals')))
  const [invoice] = JSON.parse(zip.readAsText('fr-service-collections-review.json'))
  assert.equal(invoice.payments, '25.00')
  assert.deepEqual(invoice.allocations, allocations)
  assert.equal(invoice.supplyKind, 'services')
})
