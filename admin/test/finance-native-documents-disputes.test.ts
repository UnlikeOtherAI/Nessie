import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { FinanceNativeDisputePrefixSchema } from '@nessie/schemas/finance-native-disputes'
import { makeNativeDocumentsFixture } from '../e2e/finance-native-documents/data'
import { invoiceDisputeCommand, invoiceDisputeModel, invoiceDisputeParts, loadInvoiceDisputes }
  from '../src/facades/finance-native-documents/disputes'

const fixture = () => {
  const { document: invoice, point } = makeNativeDocumentsFixture()
  assert.ok(invoice.kind === 'invoice')
  const prefix = FinanceNativeDisputePrefixSchema.parse({ coverage: { ...point, protocol: 'native-disputes-v1',
    state: 'complete', scope: 'recorded_native_only', origin: 'native_ledger_genesis',
    externalDisputes: 'not_assessed', unrecordedDisputes: 'not_assessed', commitment: 'd'.repeat(64) },
  invoiceIds: [invoice.id], history: [], invoices: [{ invoiceId: invoice.id, invoiceEvidenceHash: invoice.evidenceHash,
    disputedGross: { currency: 'GBP', amount: '0.00' }, activeDisputeIds: [] }] })
  return { invoice, prefix }
}

test('record and resolution bind the current invoice and exact reviewed amounts, source and sequence', () => {
  const { invoice, prefix } = fixture()
  const [net, tax] = invoiceDisputeParts(invoice)
  assert.equal(net?.description, 'Retained consulting')
  assert.equal(tax?.taxRate, '20')
  assert.ok(net && tax)
  const values = { effectiveDate: '2026-11-08', reason: 'Questioned delivery', reference: 'Customer call',
    amounts: { [net.key]: '0,01', [tax.key]: '0.02' } }
  const key = randomUUID(), id = randomUUID()
  const record = invoiceDisputeCommand(invoice, prefix, values, key, id)
  assert.ok(record.kind === 'record')
  assert.deepEqual(record.input.components, [
    { lineId: 'line-1', kind: 'net', componentId: '', money: { currency: 'GBP', amount: '0.01' } },
    { lineId: 'line-1', kind: 'tax', componentId: 'tax', money: { currency: 'GBP', amount: '0.02' } },
  ])
  assert.equal(record.input.expectedThroughSequence, prefix.coverage.throughSequence)
  assert.equal(record.input.invoiceEvidenceHash, invoice.evidenceHash)
  assert.deepEqual(record.input.evidence, { kind: 'human_recorded_statement', reference: 'Customer call' })
  const resolved = invoiceDisputeCommand(invoice, prefix, { ...values, amounts: {} }, randomUUID(), randomUUID(), id)
  assert.ok(resolved.kind === 'resolve')
  assert.equal(resolved.input.disputeId, id)
  assert.equal(Object.hasOwn(resolved.input, 'components'), false)
  assert.throws(() => invoiceDisputeCommand(invoice, prefix, { ...values, amounts: { [net.key]: '1e2' } }, key, id))
})

test('private history rejects mismatched selected team, original evidence and invoice id', async () => {
  const { invoice, prefix } = fixture()
  const get = (payload: unknown) => ({ get: async () => payload }) as Pick<ApiClient, 'get'>
  assert.deepEqual(await loadInvoiceDisputes(get(prefix), invoice), prefix)
  const foreign = { ...prefix, coverage: { ...prefix.coverage, teamId: randomUUID() } }
  await assert.rejects(loadInvoiceDisputes(get(foreign), invoice))
  await assert.rejects(loadInvoiceDisputes(get({ ...prefix,
    invoices: [{ ...prefix.invoices[0], invoiceEvidenceHash: 'f'.repeat(64) }] }), invoice))
  const migratedId = randomUUID()
  await assert.rejects(loadInvoiceDisputes(get({ ...prefix, invoiceIds: [migratedId],
    invoices: [{ ...prefix.invoices[0], invoiceId: migratedId }] }), invoice))
  const empty = invoiceDisputeModel(prefix, 'en-GB', key => key)
  assert.equal(empty.summary.facts[0]?.value, '0.00 GBP')
  assert.deepEqual(JSON.parse(JSON.stringify(empty)), empty)
})
