import test from 'node:test'
import { NativeActionReviewSchema } from '../src/facades/finance-native-actions/contracts'
import { createFinanceNativeActionGateway } from '../src/facades/finance-native-actions/gateway'
import type { ApiClient } from '@nessie/client-core'
import assert from 'node:assert/strict'
import { makeNativeActionsData, makeNativeActionReview, nativeActionId, nativeFixtureReceipt }
  from '../e2e/finance-native-actions/data'
import { buildNativeActionCommand, emptyNativeActionBuffer, nativeContextMatches, receiptMatches,
  reviveNativeActionBuffer, sameReviewedCommand } from '../src/facades/finance-native-actions/model'

const invoiceInput = (country: 'GB' | 'CZ' = 'GB') => {
  const data = makeNativeActionsData(country)
  const buffer = { ...emptyNativeActionBuffer('invoice', data.invoice.ledgerId, nativeActionId(8)), fields: data.fields }
  return { ...data, buffer }
}
test('invoice input pins the exact saved revision/hash and dated issuer facts without default authority', () => {
  for (const country of ['GB', 'CZ'] as const) {
    const f = invoiceInput(country)
    const input = buildNativeActionCommand(f.invoice, f.buffer, nativeActionId(20))
    assert.equal(input.kind, 'invoice')
    if (input.kind !== 'invoice' || f.invoice.kind !== 'invoice') throw new Error('Wrong fixture')
    assert.equal(input.command.expectedDraftHash, f.invoice.draftHash)
    assert.equal(input.command.expectedDraftRevision, 1)
    assert.equal(input.command.facts.issuerEstablishedCountryCode, country)
    assert.equal(input.command.facts.electronicRecipientAgreement, true)
    assert.equal(f.invoice.issuer.issueReadiness, 'unavailable')
    assert.equal('actor' in input.command, false)
    assert.equal('customerAvailability' in input.command, false)
  }
})
test('missing answers and missing issuer evidence refuse rather than invent defaults', () => {
  const f = invoiceInput()
  for (const name of ['earlierPaymentOrInvoice', 'legalHold', 'electronicRecipientAgreement']) {
    const fields: Record<string, string> = { ...f.buffer.fields }; delete fields[name]
    const buffer = { ...f.buffer, fields }
    assert.throws(() => buildNativeActionCommand(f.invoice, buffer, nativeActionId(20)))
  }
  const context = structuredClone(f.invoice); context.issuer.commercialProfile = null
  assert.throws(() => buildNativeActionCommand(context, f.buffer, nativeActionId(20)))
  assert.throws(() => buildNativeActionCommand(f.invoice,
    { ...f.buffer, fields: { ...f.buffer.fields, supplyDate: '2026-02-30' } }, nativeActionId(20)))
})
test('credit retains exact raw reduction and quantity without float conversion or silent line omission', () => {
  const f = makeNativeActionsData('CZ')
  const buffer = { ...emptyNativeActionBuffer('credit', f.credit.ledgerId, nativeActionId(14)),
    fields: { seriesId: nativeActionId(13), correctionCase: 'agreed_price_reduction', reason: 'Dohodnutá sleva',
      issueDate: '2026-11-09', eventDate: '2026-11-09', vatStatusUnchanged: 'yes',
      accountingPeriodEnd: '2026-12-31', vatPeriodEnd: '2026-11-30', legalHold: 'no' },
    lines: [{ lineId: 'consulting', selected: true, netAmount: '33.330', quantity: '0.333300' }] }
  const input = buildNativeActionCommand(f.credit, buffer, nativeActionId(20))
  assert.equal(input.kind, 'credit')
  if (input.kind !== 'credit') throw new Error('Wrong fixture')
  assert.deepEqual(input.command.lines, [{ lineId: 'consulting', netAmount: '33.330', quantity: '0.333300' }])
  assert.equal(input.command.originalInvoiceId, nativeActionId(14))
  assert.equal(input.command.expectedCorrectionSequence, '0')
  for (const bad of ['33,33', '1e2', '-1', '00.10', '1.0001']) {
    assert.throws(() => buildNativeActionCommand(f.credit,
      { ...buffer, lines: [{ ...buffer.lines[0]!, netAmount: bad }] }, nativeActionId(20)))
  }
  assert.throws(() => buildNativeActionCommand(f.credit,
    { ...buffer, lines: [...buffer.lines, { ...buffer.lines[0]!, lineId: 'unknown' }] }, nativeActionId(20)))
})
test('a newer draft revision/hash or changed correction command requires a new review', () => {
  const f = invoiceInput()
  const input = buildNativeActionCommand(f.invoice, f.buffer, nativeActionId(20))
  const review = makeNativeActionReview(f.invoice, input)
  assert.equal(sameReviewedCommand(input, review), true)
  const newer = structuredClone(f.invoice)
  if (newer.kind !== 'invoice') throw new Error('Wrong fixture')
  newer.draft.revision++; newer.draftHash = '9'.repeat(64)
  assert.equal(sameReviewedCommand(buildNativeActionCommand(newer, f.buffer, nativeActionId(20)), review), false)
})
test('receipt recovery matches ledger, action, key and full-command hash independently', () => {
  const f = invoiceInput(); const review = makeNativeActionReview(f.invoice,
    buildNativeActionCommand(f.invoice, f.buffer, nativeActionId(20)))
  const receipt = nativeFixtureReceipt(review)
  assert.equal(receiptMatches(review, receipt), true)
  for (const patch of [{ ledgerId: nativeActionId(21) }, { key: nativeActionId(21) },
    { inputHash: '9'.repeat(64) }, { action: 'credit.issue' as const }])
    assert.equal(receiptMatches(review, { ...receipt, ...patch }), false)
})
test('restoration preserves newer fields and refuses cross-target, cross-ledger and malformed attempts', () => {
  const f = invoiceInput(); const reviewed = makeNativeActionReview(f.invoice,
    buildNativeActionCommand(f.invoice, f.buffer, nativeActionId(20)))
  const buffer = { ...f.buffer, fields: { ...f.buffer.fields, supplyDate: 'newer unfinished date' },
    attempt: { reviewed, receipt: null } }
  const restore = (value: unknown) => reviveNativeActionBuffer(value, 'invoice', f.invoice.ledgerId, nativeActionId(8))
  assert.equal(restore(buffer)?.fields.supplyDate, 'newer unfinished date')
  assert.equal(restore({ ...buffer, targetId: nativeActionId(99) }), null)
  assert.equal(restore({ ...buffer, ledgerId: nativeActionId(99) }), null)
  const wrongReceipt = { ...nativeFixtureReceipt(reviewed), key: nativeActionId(99) }
  assert.equal(restore({ ...buffer, attempt: { reviewed, receipt: wrongReceipt } }), null)
})
test('context admission is selected-team and original-debtor scoped', () => {
  const f = invoiceInput()
  assert.equal(nativeContextMatches(f.invoice, 'invoice', f.invoice.ledgerId,
    nativeActionId(8), nativeActionId(1), nativeActionId(2)), true)
  assert.equal(nativeContextMatches(f.invoice, 'invoice', f.invoice.ledgerId,
    nativeActionId(8), nativeActionId(1), nativeActionId(99)), false)
  const wrong = structuredClone(f.credit)
  if (wrong.kind !== 'credit') throw new Error('Wrong fixture')
  wrong.original.economicDebtor = { ...wrong.original.economicDebtor, teamId: nativeActionId(99) }
  assert.equal(nativeContextMatches(wrong, 'credit', wrong.ledgerId,
    nativeActionId(14), nativeActionId(1), nativeActionId(2)), false)
})

test('source preparation rejects fabricated country evaluation and accepted-rule results', () => {
  const f = invoiceInput()
  const review = makeNativeActionReview(f.invoice, buildNativeActionCommand(f.invoice, f.buffer, nativeActionId(20)))
  assert.equal(NativeActionReviewSchema.safeParse(review).success, true)
  if (review.kind !== 'invoice') throw new Error('Wrong fixture')
  assert.equal(NativeActionReviewSchema.safeParse({ ...review,
    preparation: { ...review.preparation, countryEvaluation: 'accepted' } }).success, false)
  assert.equal(NativeActionReviewSchema.safeParse({ ...review, rules: { status: 'accepted' } }).success, false)
})
test('recovery adapter uses the actual API14 read-only route with the original action and key', async () => {
  const paths: string[] = []
  const api = { get: async (path: string) => { paths.push(path)
    return { receipt: null, customerAvailability: 'not_asserted' } } } as Pick<ApiClient, 'get'>
  const gateway = createFinanceNativeActionGateway(api, {
    load: async () => { throw new Error('Recovery must not load a source') },
    review: async () => { throw new Error('Recovery must not request a new review') },
  })
  await gateway.recover({ ledgerId: nativeActionId(11), key: nativeActionId(20), action: 'invoice.issue' })
  assert.deepEqual(paths, ['/api/v1/finance/native/operations/' + nativeActionId(20)
    + '?ledgerId=' + nativeActionId(11) + '&action=invoice.issue'])
  assert.equal(gateway.issueInvoice, undefined)
  assert.equal(gateway.issueCredit, undefined)
})
