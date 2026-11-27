import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeAllocationFixture } from './finance-native-allocation.fixture.js'
import { lockFinanceNativeLedger } from '../src/services/finance-native-core/transaction.js'
import { allocateFinanceNativeSource, reverseFinanceNativeAllocation,
  recordFinanceNativeRefund } from '../src/services/finance-native-allocation/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
type Fixture = Awaited<ReturnType<typeof createFinanceNativeAllocationFixture>>
const due = async (f: Fixture, invoiceId: string) => (await f.reads.getInvoiceBalance(f.actor,
  { snapshot: f.snapshot, invoiceId })).balance.outstanding.amount
const available = async (f: Fixture, source: Parameters<Fixture['refundCommand']>[0]) =>
  (await f.reads.getSourceCapacity(f.actor, { snapshot: f.snapshot, source })).capacity.available.amount
const loss = (db: PrismaClient) => new Proxy(db, { get(target, key) {
  if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>,
    options: { isolationLevel: 'ReadCommitted'; maxWait: number; timeout: number }) => {
    await target.$transaction(work, options)
    throw Error('Simulated committed response loss')
  }
  const value = Reflect.get(target, key)
  return typeof value === 'function' ? value.bind(target) : value
} })

const barrier = () => { let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve }); return { promise, release } }
const holdLedger = async (f: Fixture) => {
  const entered = barrier(), resume = barrier(); let pid = 0
  const done = f.prisma.$transaction(async tx => {
    await lockFinanceNativeLedger(tx, f.ledgerId)
    pid = (await tx.$queryRaw<Array<{ pid: number }>>
      `SELECT pg_backend_pid() AS pid`)[0]!.pid
    entered.release(); await resume.promise
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  await entered.promise
  return { pid, release: async () => { resume.release(); await done } }
}
const waitForBlocked = async (f: Fixture, pid: number, expected: number) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const rows = await f.prisma.$queryRaw<Array<{ count: bigint }>>
      `SELECT count(*) FROM pg_stat_activity
      WHERE ${pid}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`
    if (rows[0]!.count >= BigInt(expected)) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected actual ledger-lock contention')
}

dbTest('third-party receipt allocation, full inverse and recorded refund retain exact independent balances', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement()
  const command = await f.allocationCommand(invoice.receipt.resultId, cash.source, '120.00')
  const accepted = await f.allocate(command)
  assert.equal(await due(f, invoice.receipt.resultId), '0.00')
  assert.equal(await available(f, cash.source), '30.00')
  const observed = await f.refundCommand(cash.source, '30.00')
  const refund = await f.refund(observed)
  assert.equal(await due(f, invoice.receipt.resultId), '0.00', 'refund is not a second invoice reduction')
  assert.equal(await available(f, cash.source), '0.00')
  const inverse = await f.reversalCommand(command.allocationId)
  const reversed = await f.reverse(inverse)
  assert.equal(await available(f, cash.source), '120.00')
  assert.equal(await due(f, invoice.receipt.resultId), '120.00')
  assert.deepEqual(await f.allocate(command), { receipt: accepted.receipt, replayed: true })
  assert.deepEqual(await f.reverse(inverse), { receipt: reversed.receipt, replayed: true })
  assert.deepEqual(await f.refund(observed), { receipt: refund.receipt, replayed: true })
  await assert.rejects(f.reverse(await f.reversalCommand(command.allocationId)), { code: 'already_reversed' })
  const retained = await f.prisma.financeNativeAllocation.findFirstOrThrow({
    where: { ledgerId: f.ledgerId, id: command.allocationId }, include: { reversal: true } })
  assert.equal(retained.amount.toString(), '120')
  assert.equal(retained.disputedAmount, null)
  assert.equal(retained.operationId, accepted.receipt.id)
  assert.equal(retained.reversal?.operationId, reversed.receipt.id)
  const source = await f.reads.getSourceCapacity(f.actor, { snapshot: f.snapshot, source: cash.source })
  assert.ok('payer' in source.record.value)
  assert.deepEqual(source.compatibility.economicDebtor, f.reference)
})

dbTest('backdated allocation/refund cannot spend value before its restoring reversal; refusal writes nothing', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement('100.00')
  const command = await f.allocationCommand(invoice.receipt.resultId, cash.source)
  await f.allocate(command); await f.reverse(await f.reversalCommand(command.allocationId))
  const sequence = await f.sequence()
  await assert.rejects(f.allocate(await f.allocationCommand(invoice.receipt.resultId, cash.source,
    '100.00', '2026-01-06')), { code: 'capacity_exceeded' })
  await assert.rejects(f.refund(await f.refundCommand(cash.source, '100.00', '2026-01-06')),
    { code: 'capacity_exceeded' })
  assert.equal(await f.sequence(), sequence)
  assert.equal(await available(f, cash.source), '100.00')
  await f.refund(await f.refundCommand(cash.source, '100.00', '2026-01-07'))
  assert.equal(await available(f, cash.source), '0.00')
  assert.equal(await due(f, invoice.receipt.resultId), '120.00')
})

dbTest('destination historical due remains bounded when a different source has current capacity', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), first = await f.settlement(), second = await f.settlement()
  const command = await f.allocationCommand(invoice.receipt.resultId, first.source, '120.00')
  await f.allocate(command); await f.reverse(await f.reversalCommand(command.allocationId))
  await assert.rejects(f.allocate(await f.allocationCommand(invoice.receipt.resultId, second.source,
    '120.00', '2026-01-06')), { code: 'capacity_exceeded' })
  await f.allocate(await f.allocationCommand(invoice.receipt.resultId, second.source, '120.00', '2026-01-07'))
  assert.equal(await due(f, invoice.receipt.resultId), '0.00')
})

dbTest('a later effective allocation constrains an earlier refund even before it becomes currently active', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement()
  await f.allocate(await f.allocationCommand(invoice.receipt.resultId, cash.source, '120.00', '2099-01-01'))
  await assert.rejects(f.refund(await f.refundCommand(cash.source, '40.00')), { code: 'capacity_exceeded' })
  await f.refund(await f.refundCommand(cash.source, '30.00'))
  assert.equal(await due(f, invoice.receipt.resultId), '120.00')
  const atFuture = await f.prisma.financeNativeRefund.count({ where: { ledgerId: f.ledgerId } })
  assert.equal(atFuture, 1)
})

dbTest('whole-ledger CAS races admit one different-key spend; identical original attempts replay once', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement('100.00')
  const first = await f.allocationCommand(invoice.receipt.resultId, cash.source)
  const second = { ...first, key: randomUUID(), allocationId: randomUUID() }
  const hold = await holdLedger(f)
  const pending = Promise.allSettled([f.allocate(first), f.allocate(second)])
  try { await waitForBlocked(f, hold.pid, 2) } finally { await hold.release() }
  const outcomes = await pending
  assert.equal(outcomes.filter(value => value.status === 'fulfilled').length, 1)
  const rejected = outcomes.find(value => value.status === 'rejected')
  assert.ok(rejected?.status === 'rejected'); assert.equal(rejected.reason.code, 'stale_sequence')
  const invoice2 = await f.invoice(), cash2 = await f.settlement('100.00')
  const original = await f.allocationCommand(invoice2.receipt.resultId, cash2.source)
  const retryHold = await holdLedger(f)
  const retryPending = Promise.all([f.allocate(original), f.allocate(original)])
  try { await waitForBlocked(f, retryHold.pid, 2) } finally { await retryHold.release() }
  const retries = await retryPending
  assert.deepEqual(retries[0]!.receipt, retries[1]!.receipt)
  assert.equal(retries.filter(value => value.replayed).length, 1)
  assert.equal(await f.prisma.financeNativeAllocation.count({ where: { ledgerId: f.ledgerId,
    settlementId: cash2.source.settlementId } }), 1)
})

dbTest('all three response-loss paths preserve accepted receipts before stale sequence and domain checks', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement()
  const allocate = await f.allocationCommand(invoice.receipt.resultId, cash.source, '120.00')
  await assert.rejects(allocateFinanceNativeSource(loss(f.prisma), f.actor, allocate), { reason: 'transaction_failed' })
  const allocationReceipt = await f.allocate(allocate)
  assert.equal(allocationReceipt.replayed, true)
  const inverse = await f.reversalCommand(allocate.allocationId)
  await assert.rejects(reverseFinanceNativeAllocation(loss(f.prisma), f.actor, inverse), { reason: 'transaction_failed' })
  const reversalReceipt = await f.reverse(inverse)
  assert.equal(reversalReceipt.replayed, true)
  const refund = await f.refundCommand(cash.source, '150.00')
  await assert.rejects(recordFinanceNativeRefund(loss(f.prisma), f.actor, refund), { reason: 'transaction_failed' })
  const refundReceipt = await f.refund(refund)
  assert.equal(refundReceipt.replayed, true)
  assert.deepEqual((await f.allocate(allocate)).receipt, allocationReceipt.receipt)
  assert.deepEqual((await f.reverse(inverse)).receipt, reversalReceipt.receipt)
  assert.equal(await available(f, cash.source), '0.00')
  assert.equal(await f.prisma.financeNativeRefund.count({ where: { ledgerId: f.ledgerId } }), 1)
  await assert.rejects(f.refund({ ...refund, money: { currency: 'GBP', amount: '149.00' } }),
    { reason: 'operation_collision' })
})

dbTest('refund source-key dedup is distinct from receipt replay and action/key collisions', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement()
  const refund = await f.refundCommand(cash.source, '10.00')
  const accepted = await f.refund(refund)
  await assert.rejects(f.refund({ ...refund, key: randomUUID(), refundId: randomUUID(),
    expectedThroughSequence: await f.sequence() }), { code: 'source_key_conflict' })
  const allocation = await f.allocationCommand(invoice.receipt.resultId, cash.source, '10.00')
  await assert.rejects(f.allocate({ ...allocation, key: refund.key }), { reason: 'operation_collision' })
  assert.deepEqual((await f.refund(refund)).receipt, accepted.receipt)
  assert.equal(await available(f, cash.source), '140.00')
})

dbTest('reviewed association changes cannot transfer debtor capacity, currency or selected-team source', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), original = await f.settlement(), other = { ...f.reference, nativeRecordId: 'record-2' }
  await f.remap(invoice.receipt.resultId, other)
  const wrongDebtor = await f.settlement('150.00', other), wrongCurrency = await f.settlement('150.00', f.reference, 'EUR')
  for (const cash of [wrongDebtor, wrongCurrency]) await assert.rejects(f.allocate(
    await f.allocationCommand(invoice.receipt.resultId, cash.source)), { code: 'incompatible_scope' })
  await f.allocate(await f.allocationCommand(invoice.receipt.resultId, original.source))
  const foreign = await createFinanceNativeAllocationFixture(); t.after(foreign.close)
  const foreignCash = await foreign.settlement()
  await assert.rejects(f.refund(await f.refundCommand(foreignCash.source, '1.00')), { code: 'source_not_found' })
  assert.equal(await due(f, invoice.receipt.resultId), '20.00')
  const document = await f.reads.getDocument(f.actor, { snapshot: f.snapshot,
    kind: 'invoice', documentId: invoice.receipt.resultId })
  assert.deepEqual(document.document.value.economicDebtor, f.reference)
  assert.deepEqual(document.document.value.association.client, other)
})

dbTest('credit allocation/reversal/refund do not replenish issued correction capacity or rewrite evidence', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement('50.00')
  await f.allocate(await f.allocationCommand(invoice.receipt.resultId, cash.source, '50.00'))
  const credit = await f.credit(invoice.receipt.resultId)
  const evidence = await f.prisma.financeNativeDocumentEvidence.findFirstOrThrow({
    where: { ledgerId: f.ledgerId, documentId: credit.result.receipt.resultId } })
  const components = await f.prisma.financeNativeDocumentComponent.findMany({ where: { ledgerId: f.ledgerId,
    documentId: credit.result.receipt.resultId }, orderBy: [{ lineId: 'asc' }, { kind: 'asc' }, { componentId: 'asc' }] })
  const allocate = await f.allocationCommand(invoice.receipt.resultId, credit.source, '70.00', '2026-01-06')
  await f.allocate(allocate)
  assert.equal(await due(f, invoice.receipt.resultId), '0.00')
  await f.refund(await f.refundCommand(credit.source, '50.00'))
  assert.equal(await due(f, invoice.receipt.resultId), '0.00')
  await f.reverse(await f.reversalCommand(allocate.allocationId))
  await f.refund(await f.refundCommand(credit.source, '70.00'))
  assert.equal(await available(f, credit.source), '0.00')
  assert.equal(await due(f, invoice.receipt.resultId), '70.00')
  assert.deepEqual(await f.prisma.financeNativeDocumentEvidence.findFirstOrThrow({ where: {
    ledgerId: f.ledgerId, documentId: credit.result.receipt.resultId } }), evidence)
  assert.deepEqual(await f.prisma.financeNativeDocumentComponent.findMany({ where: { ledgerId: f.ledgerId,
    documentId: credit.result.receipt.resultId }, orderBy: [{ lineId: 'asc' }, { kind: 'asc' }, { componentId: 'asc' }] }),
  components)
  await assert.rejects(f.credit(invoice.receipt.resultId), { reason: 'rules_refused' })
  const current = await f.prisma.financeNativeDocument.findMany({ where: { ledgerId: f.ledgerId,
    originalInvoiceId: invoice.receipt.resultId }, select: { grossAmount: true } })
  assert.equal(current.length, 1); assert.equal(current[0]!.grossAmount.toString(), '120')
})

dbTest('unreviewed attachment, future outflow, wrong money and missing action grant leave intent and ledger intact', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const cash = await f.settlement(), invoice = await f.invoice()
  const command = await f.refundCommand(cash.source, '10.00'), saved = structuredClone(command)
  const sequence = await f.sequence()
  await assert.rejects(f.refund({ ...command, evidence: { ...command.evidence, attachmentId: randomUUID() } }),
    { code: 'evidence_unavailable' })
  await assert.rejects(f.refund({ ...command, refundedDate: '2099-01-01' }), { code: 'invalid_effective_date' })
  await assert.rejects(f.refund({ ...command, money: { currency: 'EUR', amount: '10.00' } }),
    { code: 'incompatible_scope' })
  assert.deepEqual(command, saved); assert.equal(await f.sequence(), sequence)
  await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    resourceType: 'finance_settlement', action: 'link' } })
  await assert.rejects(f.allocate(await f.allocationCommand(invoice.receipt.resultId, cash.source)),
    { reason: 'policy_denied' })
  assert.equal(await f.sequence(), sequence)
})


dbTest('original authority withdrawal while actually waiting refuses before allocation effects', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement()
  const command = await f.allocationCommand(invoice.receipt.resultId, cash.source)
  const hold = await holdLedger(f)
  const pending = assert.rejects(f.allocate(command), { reason: 'authority_denied' })
  try {
    await waitForBlocked(f, hold.pid, 1)
    await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
      data: { revokedAt: new Date() } })
  } finally { await hold.release() }
  await pending
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
  assert.equal(await f.prisma.financeNativeAllocation.count({ where: { ledgerId: f.ledgerId } }), 0)
})


dbTest('effect receipt uses its own grant while independent displayed source/document reads still refuse', async t => {
  const f = await createFinanceNativeAllocationFixture(); t.after(f.close)
  const invoice = await f.invoice(), cash = await f.settlement()
  await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    resourceType: { in: ['finance_invoice', 'finance_credit', 'finance_settlement'] }, action: 'view' } })
  const command = await f.allocationCommand(invoice.receipt.resultId, cash.source)
  const allocated = await f.allocate(command)
  assert.equal(allocated.receipt.action, 'allocation.create')
  const inverse = await f.reverse(await f.reversalCommand(command.allocationId))
  assert.equal(inverse.receipt.action, 'allocation.reverse')
  const refund = await f.refund(await f.refundCommand(cash.source, '150.00'))
  assert.equal(refund.receipt.action, 'refund.record')
  await assert.rejects(f.reads.getInvoiceBalance(f.actor, { snapshot: f.snapshot,
    invoiceId: invoice.receipt.resultId }), { reason: 'policy_denied' })
  assert.deepEqual((await f.allocate(command)).receipt, allocated.receipt)
})
