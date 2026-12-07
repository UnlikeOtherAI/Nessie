import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { nativeDocumentMoney, nativeDocumentPath, nativeDocumentSnapshotFromParams,
  nativeDocumentFailure, sameNativeClient } from '../src/facades/finance-native-documents/model'
import { NativeDocumentDetailSchema, NativeDocumentInventorySchema } from
  '../src/facades/finance-native-documents/contracts'
import { makeNativeDocumentsFixture, nativeLedgerId } from '../e2e/finance-native-documents/data'

test('native financial formatting preserves values beyond Number precision and each currency', () => {
  assert.equal(nativeDocumentMoney({ currency: 'GBP', amount: '9007199254740993.01' }, 'en-GB'),
    '9,007,199,254,740,993.01 GBP')
  assert.equal(nativeDocumentMoney({ currency: 'GBP', amount: '9007199254740993.01' }, 'en-GB', 'symbol'),
    '£9,007,199,254,740,993.01')
  assert.equal(nativeDocumentMoney({ currency: 'EUR', amount: '-0.05' }, 'de', 'symbol'), '-0,05\u00a0€')
  assert.equal(nativeDocumentMoney({ currency: 'CZK', amount: '1234.5' }, 'de'), '1.234,50 CZK')
  assert.equal(nativeDocumentMoney({ currency: 'JPY', amount: '1234' }, 'en-GB'), '1,234 JPY')
  assert.equal(nativeDocumentMoney({ currency: 'GBP', amount: '-0.01' }, 'en-GB'), '-0.01 GBP')
  assert.equal(nativeDocumentMoney({ currency: 'KWD', amount: '-0.1' }, 'ar-EG'), '\u061c-٠٫١٠٠ KWD')
  assert.equal(nativeDocumentMoney({ currency: 'USD', amount: '9007199254740993.09' }, 'fa-IR'),
    '۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳٫۰۹ USD')
})
test('cold document links retain all independent history boundaries', () => {
  const f = makeNativeDocumentsFixture()
  const url = new URL(nativeDocumentPath('invoice', f.document.id, f.point), 'http://fixture.test')
  assert.equal(url.pathname, '/finance/live/invoices/' + f.document.id)
  assert.deepEqual(nativeDocumentSnapshotFromParams(nativeLedgerId, url.searchParams), {
    ledgerId: nativeLedgerId, throughSequence: f.point.throughSequence,
    knownThrough: f.point.knownThrough, effectiveThrough: f.point.effectiveThrough })
  url.searchParams.set('throughSequence', '1e2')
  assert.throws(() => nativeDocumentSnapshotFromParams(nativeLedgerId, url.searchParams))
})
test('invoice and credit fixtures use the same strict landed document response contract', async () => {
  for (const kind of ['invoice', 'credit'] as const) {
    const f = makeNativeDocumentsFixture('ready', kind)
    assert.equal(NativeDocumentDetailSchema.parse(f.detail).document.value.kind, kind)
    const data = await f.reader.listDocuments({ snapshot: { ledgerId: nativeLedgerId }, kind, filter: null, limit: 25 })
    assert.equal(NativeDocumentInventorySchema.parse(data).page.documents.length, 1)
  }
})
test('reviewed grouping and original debtor remain independent exact reference filters', async () => {
  const f = makeNativeDocumentsFixture('remapped')
  assert.equal(sameNativeClient(f.document.economicDebtor, f.document.association.client), false)
  for (const basis of ['economic_debtor', 'reviewed_association'] as const) {
    const data = NativeDocumentInventorySchema.parse(await f.reader.listDocuments({
      snapshot: { ledgerId: nativeLedgerId }, kind: 'invoice', limit: 25, filter: { basis, client: f.reference } }))
    assert.equal(data.page.documents.length, basis === 'economic_debtor' ? 1 : 0)
  }
})
test('structured failures never return protected diagnostic prose', () => {
  assert.equal(nativeDocumentFailure(new ApiClientError('retained private data', 'UNKNOWN', 403)), 'denied')
  assert.equal(nativeDocumentFailure(new ApiClientError('secret', 'FINANCE_NATIVE_READ_INVALID_CURSOR', 400)), 'invalidRoute')
  assert.equal(nativeDocumentFailure(new Error('private customer details')), 'unavailable')
})
test('strict response parsing refuses fabricated coverage, numeric money and policy additions', () => {
  const f = makeNativeDocumentsFixture()
  assert.equal(NativeDocumentDetailSchema.safeParse({ ...f.detail, coverage: { ...f.detail.coverage,
    externalBooks: 'complete' } }).success, false)
  assert.equal(NativeDocumentDetailSchema.safeParse({ ...f.detail, document: { ...f.detail.document,
    value: { ...f.document, calculation: { ...f.document.calculation, grossAmount: 120 } } } }).success, false)
  assert.equal(NativeDocumentDetailSchema.safeParse({ ...f.detail, canIssue: true }).success, false)
})
