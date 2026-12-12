import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createSettlementFixture } from './finance-native-settlement.fixture.js'
import { createFinanceNativeReadService } from '../src/services/finance-native-read/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip

dbTest('settlement pages pin finite history and filter immutable debtor, never payer or ambient project', async t => {
  const f = await createSettlementFixture(); t.after(f.close)
  await f.grant({ resourceType: 'finance_settlement', action: 'view' })
  const first = await f.request(), second = await f.request()
  const [firstId, secondId, laterId] = [randomUUID(), randomUUID(), randomUUID()].sort()
  first.settlementId = firstId!; second.settlementId = secondId!
  await f.settlements.recordFinanceNativeSettlement(f.actor, first)
  await f.settlements.recordFinanceNativeSettlement(f.actor, second)
  const query = { snapshot: { ledgerId: f.ledgerId }, limit: 1 }
  const page = await f.reads.listSettlements(f.actor, query)
  assert.equal(page.settlements.length, 1); assert.equal(page.pageCoverage, 'page'); assert.ok(page.nextCursor)
  const later = await f.request(); later.settlementId = laterId!
  await f.settlements.recordFinanceNativeSettlement(f.actor, later)
  const next = await f.reads.listSettlements(f.actor, { ...query, cursor: page.nextCursor! })
  assert.deepEqual(next.snapshot, page.snapshot); assert.equal(next.settlements.length, 1)
  assert.equal(next.settlements[0]!.value.id, second.settlementId)
  assert.equal(next.pageCoverage, 'exhausted'); assert.equal(next.nextCursor, null)
  for (const changed of [{ ...query, limit: 2 }, { ...query,
    filter: { basis: 'economic_debtor' as const, client: f.reference } }])
    await assert.rejects(f.reads.listSettlements(f.actor, { ...changed, cursor: page.nextCursor! }), { code: 'invalid_cursor' })
  const filtered = await f.reads.listSettlements(f.actor, { snapshot: query.snapshot,
    filter: { basis: 'economic_debtor', client: first.payer.reference } })
  assert.deepEqual(filtered.settlements, [], 'payer identity never transfers economic debtor grouping')
  const historical = await f.reads.listSettlements(f.actor, { snapshot: { ledgerId: f.ledgerId,
    throughSequence: '1' } })
  assert.deepEqual(historical.settlements, [], 'issuer configuration is the only fact at sequence one')
})

dbTest('detail honors sequence, knowledge and effective boundaries independently', async t => {
  const f = await createSettlementFixture(); t.after(f.close)
  await f.grant({ resourceType: 'finance_settlement', action: 'view' })
  const command = await f.request(), committed = await f.settlements.recordFinanceNativeSettlement(f.actor, command)
  const snapshot = { ledgerId: f.ledgerId }
  await assert.rejects(f.reads.getSettlement(f.actor, { snapshot: { ...snapshot,
    throughSequence: (BigInt(committed.receipt.sequence) - 1n).toString() }, settlementId: command.settlementId }),
  { code: 'not_found' })
  await assert.rejects(f.reads.getSettlement(f.actor, { snapshot: { ...snapshot,
    knownThrough: new Date(new Date(committed.receipt.knownAt).getTime() - 1).toISOString() },
  settlementId: command.settlementId }), { code: 'not_found' })
  await assert.rejects(f.reads.getSettlement(f.actor, { snapshot: { ...snapshot,
    effectiveThrough: '2026-11-06T23:59:59.999Z' }, settlementId: command.settlementId }), { code: 'not_found' })
  const detail = await f.reads.getSettlement(f.actor, { snapshot, settlementId: command.settlementId })
  assert.deepEqual(detail.settlement.event.operationId, committed.receipt.id)
  assert.equal(detail.settlement.event.knownAt, committed.receipt.knownAt)
})

dbTest('inventory/detail refuse foreign scope, and source capacity retains its independent invoice/credit grants', async t => {
  const f = await createSettlementFixture(), foreign = await createSettlementFixture()
  t.after(f.close); t.after(foreign.close)
  await f.grant({ resourceType: 'finance_settlement', action: 'view' })
  const command = await f.request(); await f.settlements.recordFinanceNativeSettlement(f.actor, command)
  await assert.rejects(f.reads.listSettlements(f.actor, { snapshot: { ledgerId: foreign.ledgerId } }), { code: 'not_found' })
  await assert.rejects(f.reads.getSettlement(f.actor, { snapshot: { ledgerId: f.ledgerId },
    settlementId: randomUUID() }), { code: 'not_found' })
  await assert.rejects(f.reads.listSettlements(f.actor, { snapshot: { ledgerId: f.ledgerId }, filter: {
    basis: 'economic_debtor', client: { ...f.reference, teamId: f.sibling.id } } }), { code: 'invalid_request' })
  const reader = createFinanceNativeReadService(f.prisma)
  await assert.rejects(reader.getSourceCapacity(f.actor, { snapshot: { ledgerId: f.ledgerId },
    source: { kind: 'settlement', settlementId: command.settlementId } }), { reason: 'policy_denied' })
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  await f.grant({ resourceType: 'finance_credit', action: 'view' })
  const capacity = await reader.getSourceCapacity(f.actor, { snapshot: { ledgerId: f.ledgerId },
    source: { kind: 'settlement', settlementId: command.settlementId } })
  assert.equal(capacity.capacity.available.amount, command.money.amount)
  assert.deepEqual(capacity.compatibility.economicDebtor, f.reference)
  f.state.mode = 'unavailable'
  assert.equal((await f.reads.getSettlement(f.actor, { snapshot: { ledgerId: f.ledgerId },
    settlementId: command.settlementId })).settlement.value.money.amount, command.money.amount)
})
