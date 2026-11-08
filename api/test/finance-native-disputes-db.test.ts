import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { FinanceNativeDisputeRecordCommandSchema } from '@nessie/schemas/finance-native-disputes'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { recordFinanceNativeDispute, resolveFinanceNativeDispute,
  readFinanceNativeDisputeHistory } from '../src/services/finance-native-disputes/index.js'
import { executeFinanceNativeMutation, lockFinanceNativeLedger } from '../src/services/finance-native-core/transaction.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
async function fixture() {
  const f = await createFinanceNativeCoreFixture()
  await f.initialize(); await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  const saved = await f.saveDraft(), issued = await f.issue(saved.command)
  const invoice = await f.prisma.financeNativeDocument.findFirstOrThrow({ where: { id: issued.receipt.resultId } })
  const sequence = async () => (await f.prisma.financeNativeLedger.findUniqueOrThrow({
    where: { id: f.ledgerId } })).lastSequence.toString()
  const command = async () => ({ contractVersion: 1 as const, key: randomUUID(), ledgerId: f.ledgerId,
    disputeId: randomUUID(), invoiceId: invoice.id, invoiceEvidenceHash: invoice.evidenceHash,
    expectedThroughSequence: await sequence(), effectiveDate: '2026-11-08', reason: 'Nesouhlas s rozsahem služby',
    evidence: { kind: 'human_recorded_statement' as const, reference: 'Recorded telephone conversation' },
    components: [{ lineId: 'line-1', kind: 'net' as const, componentId: '', money: { currency: 'GBP', amount: '10' } }] })
  const record = (input: unknown) => recordFinanceNativeDispute(f.prisma, f.actor, input)
  const resolve = (input: unknown) => resolveFinanceNativeDispute(f.prisma, f.actor, input)
  const history = (throughSequence?: string) => readFinanceNativeDisputeHistory(f.prisma, f.actor, {
    snapshot: { ledgerId: f.ledgerId, ...(throughSequence ? { throughSequence } : {}) }, invoiceIds: [invoice.id] })
  const resolution = async (disputeId: string) => ({ contractVersion: 1 as const,
    key: randomUUID(), ledgerId: f.ledgerId,
    resolutionId: randomUUID(), disputeId, invoiceId: invoice.id, invoiceEvidenceHash: invoice.evidenceHash,
    expectedThroughSequence: await sequence(), effectiveDate: '2026-11-08', reason: 'Resolved after review',
    evidence: { kind: 'human_recorded_statement' as const, reference: 'Reviewed resolution notes' } })
  return { ...f, invoice, sequence, command, record, resolve, history, resolution }
}
const gate = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release } }
async function hold(db: PrismaClient, ledgerId: string) {
  const entered = gate(), resume = gate(); let pid = 0
  const done = db.$transaction(async tx => {
    await lockFinanceNativeLedger(tx, ledgerId)
    pid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    entered.release(); await resume.promise
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  await entered.promise
  return { pid, release: async () => { resume.release(); await done } }
}
async function waitForBlocked(db: PrismaClient, holder: number, count: number) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity
      WHERE ${holder}::integer=ANY(pg_blocking_pids(pid)) AND wait_event_type='Lock'`
    if (Number(rows[0]?.count) >= count) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected actual overlapping ledger-lock waiters')
}

dbTest('record/resolve retain receipt actors, component evidence and exact known/sequence history; principal stays fixed',
  async t => {
    const f = await fixture(); t.after(f.close)
    await f.grant({ resourceType: 'finance_invoice', action: 'view' })
    const empty = await f.history(); assert.equal(empty.invoices[0]?.disputedGross.amount, '0.00')
    assert.equal(empty.coverage.scope, 'recorded_native_only'); assert.equal(empty.coverage.externalDisputes, 'not_assessed')
    const command = await f.command()
    await assert.rejects(f.record(command), { reason: 'policy_denied' })
    await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
    const first = await f.record(command), resolution = await f.resolution(command.disputeId)
    const closed = await f.resolve(resolution)
    assert.deepEqual(await f.record(command), { receipt: first.receipt, replayed: true })
    assert.deepEqual(await f.resolve(resolution), { receipt: closed.receipt, replayed: true })
    assert.equal((await f.history(first.receipt.sequence)).invoices[0]?.disputedGross.amount, '10.00')
    const final = await f.history()
    assert.equal(final.invoices[0]?.disputedGross.amount, '0.00'); assert.equal(final.history.length, 1)
    assert.equal(final.history[0]?.recorded.actor.humanSubject, first.receipt.actor.humanSubject)
    assert.equal(final.history[0]?.resolution?.event.operationId, closed.receipt.id)
    const retained = await f.prisma.financeNativeDocument.findUniqueOrThrow({ where: { id: f.invoice.id } })
    assert.equal(retained.grossAmount.toString(), f.invoice.grossAmount.toString())
    assert.deepEqual(retained.content, f.invoice.content); assert.equal(retained.evidenceHash, f.invoice.evidenceHash)
    await assert.rejects(f.resolve({ ...await f.resolution(command.disputeId) }), { code: 'already_resolved' })
    await assert.rejects(f.record({ ...command, reason: 'Different intent' }), { reason: 'operation_collision' })
  })

dbTest('actual same-key waiters commit once; independent keys require a new reviewed prefix', { timeout: 20000 }, async t => {
  const f = await fixture(); t.after(f.close); await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
  const command = await f.command(), blocker = await hold(f.prisma, f.ledgerId)
  const first = f.record(command), second = f.record(command)
  try { await waitForBlocked(f.prisma, blocker.pid, 2) } finally { await blocker.release() }
  const results = await Promise.all([first, second])
  assert.deepEqual(results[0].receipt, results[1].receipt)
  assert.equal(results.filter(value => value.replayed).length, 1)
  await assert.rejects(f.record({ ...command, key: randomUUID(), disputeId: randomUUID() }), { code: 'stale_prefix' })
  assert.equal(await f.prisma.financeNativeDispute.count({ where: { ledgerId: f.ledgerId } }), 1)
})

for (const failure of ['authority', 'policy'] as const)
  dbTest('original ' + failure + ' revoked while waiting refuses without an effect', { timeout: 20000 }, async t => {
    const f = await fixture(); t.after(f.close); await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
    const command = await f.command(), blocker = await hold(f.prisma, f.ledgerId)
    const pending = f.record(command)
    const refused = assert.rejects(pending, { reason: failure === 'authority' ? 'authority_denied' : 'policy_denied' })
    try {
      await waitForBlocked(f.prisma, blocker.pid, 1)
      if (failure === 'authority') await f.prisma.uoaAssuranceCredential.update({
        where: { id: f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })
      else await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id,
        resourceType: 'finance_invoice', action: 'edit' } })
    } finally { await blocker.release() }
    await refused
    assert.equal(await f.prisma.financeNativeDispute.count({ where: { ledgerId: f.ledgerId } }), 0)
    assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
  })

dbTest('committed response loss recovers the same operation before stale-domain checks', async t => {
  const f = await fixture(); t.after(f.close); await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
  const command = await f.command()
  const lost = new Proxy(f.prisma, { get(target, key) {
    if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options: { isolationLevel: 'ReadCommitted'; maxWait: number; timeout: number }) => {
      await target.$transaction(work, options); throw Error('Simulated committed response loss')
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  await assert.rejects(recordFinanceNativeDispute(lost, f.actor, command), { reason: 'transaction_failed' })
  const recovered = await f.record(command); assert.equal(recovered.replayed, true)
  assert.equal(await f.prisma.financeNativeDispute.count({ where: { ledgerId: f.ledgerId } }), 1)
})

dbTest('foreign ledger, wrong original hash, unknown component and future dates refuse without accepted receipts', async t => {
  const f = await fixture(), foreign = await fixture(); t.after(f.close); t.after(foreign.close)
  await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
  const command = await f.command()
  await assert.rejects(f.record({ ...command, ledgerId: foreign.ledgerId }), { reason: 'scope_not_found' })
  await assert.rejects(f.record({ ...command, invoiceEvidenceHash: 'f'.repeat(64) }), { code: 'invoice_mismatch' })
  await assert.rejects(f.record({ ...command, effectiveDate: '2999-01-01' }), { code: 'invalid_date' })
  await assert.rejects(f.record({ ...command, components: [{ ...command.components[0], lineId: 'absent' }] }),
    { code: 'invalid_history' })
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
})

dbTest('raw mutation and orphan component append are refused; retained records remain readable', async t => {
  const f = await fixture(); t.after(f.close)
  await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  const command = await f.command(); await f.record(command)
  await assert.rejects(f.prisma.$executeRaw`UPDATE finance_native_disputes SET reason='rewritten'
    WHERE ledger_id=${f.ledgerId}::uuid AND id=${command.disputeId}::uuid`)
  await assert.rejects(f.prisma.$executeRaw`DELETE FROM finance_native_dispute_components
    WHERE ledger_id=${f.ledgerId}::uuid AND dispute_id=${command.disputeId}::uuid`)
  await assert.rejects(f.prisma.$executeRaw`INSERT INTO finance_native_dispute_components
    (ledger_id,dispute_id,invoice_id,line_id,kind,component_id,amount)
    VALUES(${f.ledgerId}::uuid,${command.disputeId}::uuid,${f.invoice.id}::uuid,'line-1','tax','vat',1)`)
  assert.equal((await f.history()).history[0]?.dispute.reason, command.reason)
})

dbTest('deferred database guard rejects a trusted writer that omits the source-level capacity evaluation', async t => {
  const f = await fixture(); t.after(f.close); await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
  const command = await f.command()
  await assert.rejects(executeFinanceNativeMutation(f.prisma, f.actor, command, {
    schema: FinanceNativeDisputeRecordCommandSchema, action: 'dispute.record',
    prepare: async context => ({ resultId: command.disputeId, apply: async () => {
      await context.tx.financeNativeDispute.create({ data: { id: command.disputeId, ledgerId: f.ledgerId,
        invoiceId: f.invoice.id, invoiceEvidenceHash: f.invoice.evidenceHash, currency: 'GBP',
        reviewedThroughSequence: BigInt(command.expectedThroughSequence),
        effectiveDate: new Date(command.effectiveDate),
        reason: command.reason, evidence: command.evidence, operationId: context.operationId } })
      await context.tx.financeNativeDisputeComponent.create({ data: { ledgerId: f.ledgerId,
        disputeId: command.disputeId, invoiceId: f.invoice.id, lineId: 'line-1', kind: 'net', componentId: '',
        amount: '100.01' } })
    } }),
  }), { reason: 'transaction_failed' })
  assert.equal(await f.prisma.financeNativeDispute.count({ where: { ledgerId: f.ledgerId } }), 0)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
})
