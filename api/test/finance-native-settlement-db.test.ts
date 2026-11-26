import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createSettlementFixture, settlementGate, holdSettlementLedger, waitSettlementBlockers } from './finance-native-settlement.fixture.js'
import { createFinanceNativeSettlementService, recordFinanceNativeSettlement } from '../src/services/finance-native-settlement/index.js'
import { recoverFinanceNativeOperation, configureFinanceNativeIssuer } from '../src/services/finance-native-core/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip

dbTest('recorded settlement needs create independently; exact receipt preserves debtor, third-party payer and received date', async t => {
  const f = await createSettlementFixture(); t.after(f.close)
  const command = await f.request()
  await assert.rejects(recordFinanceNativeSettlement(f.prisma, f.actor, command), { code: 'source_preparation_required' })
  const result = await f.settlements.recordFinanceNativeSettlement(f.actor, command)
  assert.equal(result.replayed, false); assert.equal(result.receipt.action, 'settlement.record')
  assert.equal(result.receipt.effectiveAt, '2026-11-07T00:00:00.000Z')
  await assert.rejects(f.reads.getSettlement(f.actor, { snapshot: { ledgerId: f.ledgerId },
    settlementId: command.settlementId }), { reason: 'policy_denied' })
  await f.grant({ resourceType: 'finance_settlement', action: 'view' })
  const detail = await f.reads.getSettlement(f.actor, { snapshot: { ledgerId: f.ledgerId },
    settlementId: command.settlementId })
  assert.deepEqual(detail.settlement.value.economicDebtor, f.reference)
  assert.equal(detail.settlement.value.payer.reference?.nativeRecordId, 'record-2')
  assert.equal(detail.settlement.value.money.amount, command.money.amount)
  assert.equal(detail.settlement.value.receivedDate, command.receivedDate)
  assert.equal(detail.evidenceMeaning, 'recorded_observation'); assert.equal(detail.bankExecution, 'not_performed')
  assert.equal(detail.coverage.externalBooks, 'not_assessed')
  assert.equal(await f.prisma.financeNativeAllocation.count({ where: { ledgerId: f.ledgerId } }), 0)
  assert.equal(await f.prisma.financeNativeRefund.count({ where: { ledgerId: f.ledgerId } }), 0)
})

dbTest('original ledger/key replay precedes stale issuer, deleted source and dedup; a new key cannot duplicate the receipt', async t => {
  const f = await createSettlementFixture(); t.after(f.close)
  const command = await f.request(), first = await f.settlements.recordFinanceNativeSettlement(f.actor, command)
  await configureFinanceNativeIssuer(f.prisma, f.actor, { ...f.setup, key: randomUUID(),
    expectedConfigurationVersion: 1,
    configuration: { ...f.configuration, reference: { ...f.configuration.reference, configurationVersion: 2 } } })
  f.state.mode = 'unavailable'; const before = f.calls.length
  assert.deepEqual(await f.settlements.recordFinanceNativeSettlement(f.actor, command),
    { receipt: first.receipt, replayed: true })
  assert.equal(f.calls.length, before, 'replay needs no current CRM source I/O')
  await assert.rejects(f.settlements.recordFinanceNativeSettlement(f.actor, { ...command,
    money: { ...command.money, amount: '10' } }), { reason: 'operation_collision' })
  await assert.rejects(f.settlements.recordFinanceNativeSettlement(f.actor, { ...command, key: randomUUID() }), { reason: 'stale_issuer' })
  const current = { ...command, key: randomUUID(), issuer: { ...command.issuer, configurationVersion: 2 } }
  await assert.rejects(f.settlements.recordFinanceNativeSettlement(f.actor, current), { code: 'source_collision' })
  assert.equal(await f.prisma.financeNativeSettlement.count({ where: { ledgerId: f.ledgerId } }), 1)
})

dbTest('two original attempts overlap under the actual ledger lock and commit once', { timeout: 25000 }, async t => {
  const f = await createSettlementFixture(); t.after(f.close); const command = await f.request()
  const entered = settlementGate(), resume = settlementGate(); let waiting = 0
  f.hooks.beforeProviderCall = async tool => {
    if (tool === 'crm_record_get') { if (++waiting === 2) entered.release(); await resume.promise }
  }
  const first = f.settlements.recordFinanceNativeSettlement(f.actor, command)
  const second = f.settlements.recordFinanceNativeSettlement(f.actor, command)
  await entered.promise; assert.equal(waiting, 2)
  const hold = await holdSettlementLedger(f.prisma, f.ledgerId)
  f.hooks.beforeProviderCall = null; resume.release()
  try { await waitSettlementBlockers(f.prisma, hold.pid, 2) } finally { await hold.release() }
  const results = await Promise.all([first, second])
  assert.deepEqual(results[0].receipt, results[1].receipt)
  assert.equal(results.filter(result => result.replayed).length, 1)
  assert.equal(await f.prisma.financeNativeSettlement.count({ where: { ledgerId: f.ledgerId } }), 1)
  assert.equal(await f.prisma.financeNativeEvent.count({ where: { ledgerId: f.ledgerId, kind: 'settlement.record' } }), 1)
})

dbTest('response loss retains immutable settlement/receipt; current-view recovery never resubmits the effect', async t => {
  const f = await createSettlementFixture(); t.after(f.close); const command = await f.request()
  const lost = new Proxy(f.prisma, { get(target, key) {
    if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options: { isolationLevel: 'ReadCommitted'; maxWait: number; timeout: number }) => {
      const result = await target.$transaction(work, options)
      // Only the response after the settlement commit is lost. Source-admission reads must complete.
      if (result && typeof result === 'object' && 'receipt' in result) throw Error('Simulated committed response loss')
      return result
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  const service = createFinanceNativeSettlementService({ ...f.serviceDeps, prisma: lost })
  await assert.rejects(service.recordFinanceNativeSettlement(f.actor, command), { reason: 'transaction_failed' })
  f.state.mode = 'unavailable'
  const replay = await f.settlements.recordFinanceNativeSettlement(f.actor, command)
  assert.equal(replay.replayed, true)
  await f.grant({ resourceType: 'finance_settlement', action: 'view' })
  assert.deepEqual((await recoverFinanceNativeOperation(f.prisma, f.actor, { ledgerId: f.ledgerId,
    key: command.key, action: 'settlement.record' })).receipt, replay.receipt)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 1)
})

dbTest('current source revisions, original holder and exact currency are required without imported books', async t => {
  const f = await createSettlementFixture(); t.after(f.close)
  const file = await f.linkedFile(), base = f.base(); base.evidence.attachmentId = file.attachment.id
  const command = await f.request(base)
  f.state.recordVersion++
  await assert.rejects(f.settlements.recordFinanceNativeSettlement(f.actor, command), { code: 'source_changed' })
  const reviewed = await f.request(base)
  await f.prisma.attachment.update({ where: { id: file.attachment.id }, data: { filename: 'replaced-evidence.txt' } })
  await assert.rejects(f.settlements.recordFinanceNativeSettlement(f.actor, reviewed), { code: 'source_changed' })
  const foreign = await f.linkedFile(f.sibling.id), hidden = f.base()
  hidden.evidence.attachmentId = foreign.attachment.id
  await assert.rejects(f.request(hidden), { code: 'source_unavailable' })
  const noFile = await f.request()
  await assert.rejects(f.settlements.recordFinanceNativeSettlement(f.actor,
    { ...noFile, money: { currency: 'CHF', amount: '10' } }), { name: 'ZodError' })
  await assert.rejects(f.settlements.recordFinanceNativeSettlement(f.actor,
    { ...noFile, receivedDate: '9999-12-31' }), { code: 'received_date_invalid' })
  assert.equal(await f.prisma.financeNativeSettlement.count({ where: { ledgerId: f.ledgerId } }), 0)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, action: 'settlement.record' } }), 0)
})

for (const failure of ['authority', 'file', 'binding'] as const)
  dbTest('original ' + failure + ' changed after source I/O while waiting refuses without history', { timeout: 25000 }, async t => {
    const f = await createSettlementFixture(); t.after(f.close)
    const file = await f.linkedFile(), base = f.base(); base.evidence.attachmentId = file.attachment.id
    const command = await f.request(base)
    const entered = settlementGate(), resume = settlementGate()
    f.hooks.beforeProviderCall = async tool => { if (tool === 'crm_record_get') { entered.release(); await resume.promise } }
    const pending = f.settlements.recordFinanceNativeSettlement(f.actor, command)
    const refused = assert.rejects(pending, failure === 'authority' ? { reason: 'authority_denied' }
      : failure === 'binding' ? { code: 'source_unavailable' } : { code: 'source_unavailable' })
    await entered.promise
    const hold = await holdSettlementLedger(f.prisma, f.ledgerId)
    f.hooks.beforeProviderCall = null; resume.release()
    try {
      await waitSettlementBlockers(f.prisma, hold.pid, 1)
      if (failure === 'authority') await f.prisma.uoaAssuranceCredential.update({
        where: { id: f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })
      else if (failure === 'file') await f.prisma.channel.update({ where: { id: file.channel.id }, data: { visibility: 'private' } })
      else await f.prisma.financeClientBinding.update({ where: { id: f.reference.authorityBindingId },
        data: { retiredAt: new Date() } })
    } finally { await hold.release() }
    await refused
    assert.equal(await f.prisma.financeNativeSettlement.count({ where: { ledgerId: f.ledgerId } }), 0)
    assert.equal(await f.prisma.financeNativeEvent.count({ where: { ledgerId: f.ledgerId, kind: 'settlement.record' } }), 0)
  })


dbTest('two different keys with one source overlap but only one observed receipt is admitted', { timeout: 25000 }, async t => {
  const f = await createSettlementFixture(); t.after(f.close)
  const command = await f.request(), other = { ...command, key: randomUUID(), settlementId: randomUUID() }
  const entered = settlementGate(), resume = settlementGate(); let waiting = 0
  f.hooks.beforeProviderCall = async tool => {
    if (tool === 'crm_record_get') { if (++waiting === 2) entered.release(); await resume.promise }
  }
  const pending = Promise.allSettled([f.settlements.recordFinanceNativeSettlement(f.actor, command),
    f.settlements.recordFinanceNativeSettlement(f.actor, other)])
  await entered.promise; assert.equal(waiting, 2)
  const hold = await holdSettlementLedger(f.prisma, f.ledgerId)
  f.hooks.beforeProviderCall = null; resume.release()
  try { await waitSettlementBlockers(f.prisma, hold.pid, 2) } finally { await hold.release() }
  const results = await pending
  assert.equal(results.filter(value => value.status === 'fulfilled').length, 1)
  const rejected = results.find(value => value.status === 'rejected')
  assert.equal(rejected?.status === 'rejected' ? rejected.reason.code : null, 'source_collision')
  assert.equal(await f.prisma.financeNativeSettlement.count({ where: { ledgerId: f.ledgerId } }), 1)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId,
    action: 'settlement.record' } }), 1)
})

dbTest('hidden CRM records and forged authority refuse before effects; an unlinked payer stays an observation', async t => {
  const f = await createSettlementFixture(); t.after(f.close)
  for (const nativeRecordId of ['missing', 'hidden']) await assert.rejects(f.request({ ...f.base(),
    debtor: { ...f.reference, nativeRecordId } }), { code: 'source_unavailable' })
  const base = { ...f.base(), payer: { reference: null, description: 'Named payer on the observed receipt' } }
  const command = { ...base, reviewed: await f.settlements.reviewFinanceNativeSettlement(f.actor, base) }
  const original = structuredClone(command), before = f.calls.length
  await assert.rejects(recordFinanceNativeSettlement(f.prisma, JSON.parse(JSON.stringify(f.actor)), command),
    { reason: 'authority_denied' })
  assert.equal(f.calls.length, before)
  const result = await f.settlements.recordFinanceNativeSettlement(f.actor, command)
  assert.equal(result.replayed, false); assert.deepEqual(command, original)
  const row = await f.prisma.financeNativeSettlement.findFirstOrThrow({ where: { ledgerId: f.ledgerId,
    id: command.settlementId } })
  assert.deepEqual(row.payer, base.payer)
})


dbTest('new attachment-backed evidence stays refused until original reviewed source facts can be retained', async t => {
  const f = await createSettlementFixture(); t.after(f.close)
  const file = await f.linkedFile(), base = f.base(); base.evidence.attachmentId = file.attachment.id
  const command = await f.request(base), original = structuredClone(command)
  await assert.rejects(f.settlements.recordFinanceNativeSettlement(f.actor, command),
    { code: 'source_retention_unavailable' })
  assert.deepEqual(command, original)
  assert.equal(await f.prisma.financeNativeSettlement.count({ where: { ledgerId: f.ledgerId } }), 0)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId,
    key: command.key } }), 0)
})
