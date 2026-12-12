import { settlementFormPresentation, settlementReviewPresentation } from '../src/facades/finance-native-settlements/presentation'
import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { createFinanceNativeSettlementApiAdapter } from '../src/facades/finance-native-settlements/api'
import { randomUUID } from 'node:crypto'
import { makeSettlementFixture, SID } from '../e2e/finance-native-settlements/data'
import { SettlementContextSchema } from '../src/facades/finance-native-settlements/contracts'
import { buildSettlementAttempt, buildSettlementRecord, emptySettlementBuffer } from '../src/facades/finance-native-settlements/buffer'
import { inspectSettlementJournal, matchSettlementReceipt, recoverSettlementAttempt, submitSettlementAttempt,
  SettlementAttemptSchema, SettlementRefusal, verifySettlementReceipt } from '../src/facades/finance-native-settlements/attempts'
import { readSettlementContext, readSettlementSource, readSettlementInvoice,
  readSettlementInventory, snapshotOfPoint } from '../src/facades/finance-native-settlements/boundary'

const setup = async (mode = 'ready') => {
  const f = makeSettlementFixture(mode)
  const context = SettlementContextSchema.parse(await f.adapter.context())
  const source = { kind: 'settlement' as const, settlementId: f.settlement.id }
  const current = readSettlementSource(
    await f.adapter.getSourceCapacity({ snapshot: { ledgerId: f.ledgerId }, source }),
    context, source)
  const buffer = { ...emptySettlementBuffer(), amount: '10.00', currency: 'GBP', date: '2026-11-08',
    payerDescription: 'Synthetic third party', debtor: { reference: f.debtor, label: 'Synthetic original debtor' },
    evidence: { label: 'Synthetic new observed evidence', evidence: { ...f.settlement.evidence, sourceKey: SID(11) } } }
  const reviewed = await f.adapter.reviewFinanceNativeSettlement(buildSettlementRecord(buffer, context, randomUUID))
  return { ...f, context, source, current, buffer, reviewed }
}
test('settlement intent preserves third-party payer, exact money and source-key separately from operation-key', async () => {
  const f = await setup()
  f.buffer.amount = '999999999999999.99'
  const attempt = buildSettlementAttempt('settlement.record', f.buffer, f.context, { reviewed: f.reviewed }, randomUUID)
  assert.equal(attempt.action, 'settlement.record')
  if (attempt.action !== 'settlement.record') throw Error('wrong action')
  assert.equal(attempt.command.money.amount, f.buffer.amount)
  assert.deepEqual(attempt.command.debtor, f.debtor)
  assert.equal(attempt.command.payer.reference, null)
  assert.equal(attempt.command.payer.description, 'Synthetic third party')
  assert.equal(attempt.command.evidence.sourceKey, f.buffer.evidence.evidence.sourceKey)
  assert.notEqual(attempt.command.key, attempt.command.evidence.sourceKey)
})
test('missing debtor, unsupported currency, sub-cent money and impossible date refuse without changing intent', async () => {
  const f = await setup()
  for (const edit of [{ debtor: null }, { currency: 'ZZZ' }, { amount: '0.001' }, { date: '2026-02-30' }]) {
    const buffer = { ...f.buffer, ...edit }, original = structuredClone(buffer)
    assert.throws(() => buildSettlementAttempt('settlement.record', buffer, f.context, { reviewed: f.reviewed }, randomUUID))
    assert.deepEqual(buffer, original)
  }
  assert.equal(f.state.calls.length, 0)
})
test('allocation pins current watermark and original source; unknown dispute remains null', async () => {
  const f = await setup()
  const attempt = buildSettlementAttempt('allocation.create', f.buffer, f.context,
    { source: f.source, current: f.current, invoiceId: f.invoice.id }, randomUUID)
  if (attempt.action !== 'allocation.create') throw Error('wrong action')
  assert.equal(attempt.command.expectedThroughSequence, f.current.coverage.point.throughSequence)
  assert.deepEqual(attempt.command.source, f.source)
  assert.equal(attempt.command.disputedAmount, null)
  f.buffer.disputedAmount = '0.00'
  const zero = buildSettlementAttempt('allocation.create', f.buffer, f.context,
    { source: f.source, current: f.current, invoiceId: f.invoice.id }, randomUUID)
  if (zero.action !== 'allocation.create') throw Error('wrong action')
  assert.deepEqual(zero.command.disputedAmount, { currency: 'GBP', amount: '0.00' })
})
test('full reversal and observed refund are different strict commands with no bank or partial-reversal fields', async () => {
  const f = await setup(); f.buffer.reason = 'Wrong invoice selected'
  const reverse = buildSettlementAttempt('allocation.reverse', f.buffer, f.context,
    { current: f.current, allocationId: SID(40) }, randomUUID)
  assert.equal('money' in reverse.command, false)
  assert.equal(SettlementAttemptSchema.safeParse({ ...reverse, command: { ...reverse.command, amount: '1.00' } }).success, false)
  const refund = buildSettlementAttempt('refund.record', f.buffer, f.context,
    { current: f.current, source: { kind: 'credit', creditId: f.credit.id } }, randomUUID)
  if (refund.action !== 'refund.record') throw Error('wrong action')
  assert.equal(refund.command.source.kind, 'credit')
  assert.equal('invoiceId' in refund.command, false)
  assert.equal('bankAccount' in refund.command, false)
})
test('response loss recovers the original immutable receipt without resubmitting or overwriting later edits', async () => {
  const f = await setup('lost')
  const attempt = buildSettlementAttempt('settlement.record', f.buffer, f.context, { reviewed: f.reviewed }, randomUUID)
  const retained = structuredClone(attempt)
  await assert.rejects(submitSettlementAttempt(f.adapter, attempt))
  f.buffer.amount = '11.00'
  const receipt = await recoverSettlementAttempt(f.adapter, retained)
  assert.ok(receipt); assert.equal(receipt.key, retained.command.key)
  assert.equal(f.state.calls.filter(call => call.action === 'settlement.record').length, 1)
  assert.equal(f.buffer.amount, '11.00')
  assert.deepEqual(attempt, retained)
  assert.equal(f.state.settlements.length, 2)
})
test('recovery with no original receipt is read-only and cannot invent success', async () => {
  const f = await setup()
  const attempt = buildSettlementAttempt('settlement.record', f.buffer, f.context, { reviewed: f.reviewed }, randomUUID)
  assert.equal(await recoverSettlementAttempt(f.adapter, attempt), null)
  assert.deepEqual(f.state.calls.map(call => call.action), ['recover'])
})
test('receipt action, key, ledger and result must all match the retained attempt', async () => {
  const f = await setup()
  const attempt = buildSettlementAttempt('settlement.record', f.buffer, f.context, { reviewed: f.reviewed }, randomUUID)
  const receipt = await submitSettlementAttempt(f.adapter, attempt)
  for (const change of [{ action: 'refund.record' }, { key: SID(51) }, { ledgerId: SID(52) }, { resultId: SID(53) }])
    assert.throws(() => matchSettlementReceipt(attempt, { ...receipt, ...change }))
  await assert.rejects(verifySettlementReceipt(attempt, { ...receipt, inputHash: '0'.repeat(64) }))
})
test('journal refuses foreign scope, receipt substitution, duplicate keys and competing unresolved attempts', async () => {
  const f = await setup()
  const attempt = buildSettlementAttempt('settlement.record', f.buffer, f.context, { reviewed: f.reviewed }, randomUUID)
  const entry = { attempt, state: 'pending', receipt: null }
  assert.equal(inspectSettlementJournal([entry], f.ledgerId).length, 1)
  assert.throws(() => inspectSettlementJournal([entry], SID(88)))
  assert.throws(() => inspectSettlementJournal([entry, entry], f.ledgerId))
  assert.throws(() => inspectSettlementJournal([entry, { ...entry, attempt: { ...attempt,
    command: { ...attempt.command, key: randomUUID() } } }], f.ledgerId))
  assert.throws(() => inspectSettlementJournal([{ ...entry, state: 'committed' }], f.ledgerId))
  const receipt = await submitSettlementAttempt(f.adapter, attempt)
  assert.throws(() => inspectSettlementJournal([{ ...entry, state: 'committed',
    receipt: { ...receipt, resultId: SID(89) } }], f.ledgerId))
})
test('reader boundaries refuse foreign team, source replacement, currency mixing and debtor transfer', async () => {
  const f = await setup()
  assert.throws(() => readSettlementContext({ ...f.context, teamId: SID(99) },
    f.context.organizationId, f.context.teamId))
  const raw = await f.adapter.getSourceCapacity({ snapshot: { ledgerId: f.ledgerId }, source: f.source })
  assert.throws(() => readSettlementSource(raw, f.context, { kind: 'credit', creditId: f.credit.id }))
  const snapshot = snapshotOfPoint(f.current.coverage.point)
  assert.deepEqual(Object.keys(snapshot).sort(), ['effectiveThrough', 'knownThrough', 'ledgerId', 'throughSequence'])
  const invoice = await f.adapter.getInvoiceBalance({ snapshot, invoiceId: f.invoice.id })
  assert.equal(readSettlementInvoice(invoice, f.context, f.invoice.id, f.current).balance.outstanding.amount, '120.00')
  assert.throws(() => readSettlementInvoice(invoice, f.context, f.invoice.id,
    { ...f.current, compatibility: { ...f.current.compatibility, currency: 'EUR' } }))
  assert.throws(() => readSettlementInvoice(invoice, f.context, f.invoice.id, { ...f.current,
    compatibility: { ...f.current.compatibility, economicDebtor: { ...f.debtor, nativeRecordId: 'other' } } }))
})
test('inventory and detail never require a Xero connection and never infer totals from a page', async () => {
  const f = await setup()
  const page = readSettlementInventory(await f.adapter.listSettlements({ snapshot: { ledgerId: f.ledgerId },
    filter: null, limit: 25 }), f.context)
  assert.equal(page.settlements.length, 1)
  assert.equal('total' in page, false)
  assert.equal('xero' in f.context, false)
  assert.equal(f.current.coverage.externalBooks, 'not_assessed')
  assert.equal(f.current.coverage.disputes, 'unavailable')
})

test('actual transport grants never enable effects while canonical context says unavailable', async () => {
  const f = await setup()
  const paths: string[] = []
  const api = { get: async (path: string) => {
    paths.push(path)
    return { contractVersion: 1, organizationId: f.context.organizationId, teamId: f.context.teamId,
      ledger: { id: f.ledgerId }, admittedActions: [{ resourceType: 'finance_settlement', action: 'create' },
        { resourceType: 'finance_settlement', action: 'link' }, { resourceType: 'finance_settlement', action: 'revoke' }],
      effects: 'unavailable', customerAvailability: 'not_asserted' }
  } } as unknown as ApiClient
  const adapter = createFinanceNativeSettlementApiAdapter(api)
  const context = SettlementContextSchema.parse(await adapter.context())
  assert.equal(context.effects, 'unavailable')
  assert.equal(context.issuer, null)
  assert.deepEqual(paths, ['/api/v1/finance/native/context'])
  await assert.rejects(async () => adapter.reviewFinanceNativeSettlement(buildSettlementRecord(f.buffer, f.context)))
  assert.deepEqual(paths, ['/api/v1/finance/native/context'], 'No invented review endpoint or raw-record fallback')
})

test('settlement review exposes selected facts and action state without serializing the attempt', async () => {
  const f = await setup()
  const model = settlementFormPresentation('settlement.record', f.buffer, {
    active: false, ready: true, blocked: false, clientPicker: true, evidencePicker: true, problem: null,
  }, key => key)
  assert.equal(model.review.disabled, true)
  assert.equal(model.parties?.debtor.choose.disabled, true)
  assert.equal(model.evidence?.choose.disabled, true)
  assert.equal(model.amount?.value.value, '10.00')
  const review = settlementReviewPresentation('settlement.record', f.buffer, undefined, undefined, true, key => key)
  assert.equal(review.confirm.disabled, true)
  assert.equal(review.amount, '10.00 GBP')
  assert.equal(JSON.stringify(review).includes(f.buffer.evidence.evidence.sourceKey), false)
})

test('scoped issuer and settlement capabilities can load together without accepting a replacement scope', async () => {
  const f = await setup()
  const calls: string[] = []
  let releaseIssuer: () => void = () => undefined
  const issuerReply = new Promise<null>(resolve => { releaseIssuer = () => resolve(null) })
  const context = { contractVersion: 1, organizationId: f.context.organizationId, teamId: f.context.teamId,
    ledger: { id: f.ledgerId }, admittedActions: [{ resourceType: 'finance_settlement', action: 'view' },
      { resourceType: 'finance_issuer', action: 'view' }],
    effects: 'unavailable', customerAvailability: 'not_asserted' }
  const api = { get: async (path: string) => {
    calls.push(path)
    return path.includes('/issuer?') ? issuerReply : context
  } } as unknown as ApiClient
  const capabilities = { organizationId: context.organizationId, teamId: context.teamId,
    ledgerId: f.ledgerId, actions: ['allocation.create'] }
  const adapter = createFinanceNativeSettlementApiAdapter(api, undefined, async () => {
    calls.push('capabilities')
    return capabilities
  })
  const read = adapter.context()
  await new Promise<void>(resolve => setImmediate(resolve))
  try {
    assert.deepEqual(calls, ['/api/v1/finance/native/context',
      '/api/v1/finance/native/issuer?ledgerId=' + f.ledgerId, 'capabilities'])
  } finally { releaseIssuer() }
  const admitted = SettlementContextSchema.parse(await read)
  assert.deepEqual(admitted.actions, ['allocation.create'])
  const foreign = createFinanceNativeSettlementApiAdapter(api, undefined, async () => ({
    ...capabilities, teamId: SID(99),
  }))
  await assert.rejects(() => foreign.context())
})

test('a kernel refusal releases the attempt, while an uncertain answer keeps it', async () => {
  const f = await setup()
  const attempt = buildSettlementAttempt('allocation.create', { ...f.buffer, amount: '40' }, f.context,
    { current: f.current, source: { kind: 'settlement', settlementId: randomUUID() }, invoiceId: randomUUID() })
  const answer = (status: number, code: string) => createFinanceNativeSettlementApiAdapter({ post: async () => {
    throw new ApiClientError(code, code, status)
  } } as unknown as ApiClient)
  await assert.rejects(submitSettlementAttempt(answer(409, 'FINANCE_NATIVE_ALLOCATION_CAPACITY_EXCEEDED'), attempt),
    (error: unknown) => error instanceof SettlementRefusal && error.reason === 'capacity')
  for (const [status, code] of [[409, 'FINANCE_NATIVE_OPERATION_COLLISION'], [503, 'FINANCE_NATIVE_TRANSACTION_FAILED'],
    [403, 'FINANCE_NATIVE_AUTHORITY_DENIED']] as const)
    await assert.rejects(submitSettlementAttempt(answer(status, code), attempt),
      (error: unknown) => error instanceof ApiClientError && error.code === code)
})
