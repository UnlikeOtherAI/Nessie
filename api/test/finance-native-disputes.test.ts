import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { FinanceNativeDisputeHistoryEntry, FinanceNativeDisputePrefix } from '@nessie/schemas/finance-native-disputes'
import { evaluateFinanceNativeDisputeHistory, type FinanceNativeDisputeInvoice,
  type FinanceNativeDisputeAllocation } from '../src/services/finance-native-disputes/history.js'
import { financeNativeDisputeScheduleProjection } from '../src/services/finance-native-disputes/schedule.js'

const invoiceId = randomUUID(), ledgerId = randomUUID(), invoiceEvidenceHash = 'a'.repeat(64)
const money = (amount: string) => ({ currency: 'GBP' as const, amount })
const part = (amount: string) => ({ lineId: 'line', kind: 'net' as const, componentId: '', money: money(amount) })
const invoice = (): FinanceNativeDisputeInvoice => ({ invoiceId, invoiceEvidenceHash,
  currency: 'GBP', gross: money('120'), issueDate: '2026-11-01', issueEffectiveAt: '2026-11-01T09:00:00.000Z',
  components: [part('100'),
    { lineId: 'line', kind: 'tax', componentId: 'vat', money: money('20') }] })
const entry = (amount: string, sequence = '2', effectiveDate = '2026-11-02'): FinanceNativeDisputeHistoryEntry => {
  const id = randomUUID(), operationId = randomUUID()
  return { dispute: { id, ledgerId, invoiceId, invoiceEvidenceHash, currency: 'GBP', operationId,
    effectiveDate, reason: 'Customer disputes scope', evidence: { kind: 'human_recorded_statement', reference: 'Call notes' },
    components: [part(amount)] }, recorded: { actor: { humanSubject: 'uoa:human', agentId: null }, event: {
      ledgerId, sequence, operationId, entityId: id, kind: 'dispute.record', knownAt: '2026-11-08T10:00:00.000Z',
      effectiveAt: effectiveDate + 'T00:00:00.000Z' } }, resolution: null }
}
const resolved = (original: FinanceNativeDisputeHistoryEntry, sequence = '3', effectiveDate = '2026-11-04') => {
  const id = randomUUID(), operationId = randomUUID()
  return { ...original, resolution: { value: { id, ledgerId, invoiceId, invoiceEvidenceHash,
    disputeId: original.dispute.id, operationId, effectiveDate, reason: 'Reviewed agreement',
    evidence: { kind: 'human_recorded_statement' as const, reference: 'Resolution notes' } },
  actor: { humanSubject: 'uoa:human', agentId: null }, event: { ledgerId, sequence, operationId, entityId: id,
    kind: 'dispute.resolve' as const, knownAt: '2026-11-08T10:01:00.000Z', effectiveAt: effectiveDate + 'T00:00:00.000Z' } } }
}
test('empty recorded history evaluates to exact zero without changing principal', () => {
  const original = invoice(), before = structuredClone(original)
  const result = evaluateFinanceNativeDisputeHistory(original, [], [])
  assert.deepEqual(result.disputedGross, money('0.00')); assert.deepEqual(result.activeDisputeIds, [])
  assert.deepEqual(original, before)
})
test('retained original and full resolution reconstruct each recorded prefix', () => {
  const original = entry('10.01'), complete = resolved(original)
  assert.equal(evaluateFinanceNativeDisputeHistory(invoice(), [original], []).disputedGross.amount, '10.01')
  assert.deepEqual(evaluateFinanceNativeDisputeHistory(invoice(), [complete], []).activeDisputeIds, [])
  assert.equal(evaluateFinanceNativeDisputeHistory(invoice(), [complete], []).disputedGross.amount, '0.00')
  assert.equal(complete.dispute.components[0]?.money.amount, '10.01')
})
test('original component capacity is separate from invoice gross and currency', () => {
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [entry('100.01')], []), { code: 'capacity_exceeded' })
  const unknown = entry('1'); unknown.dispute.components[0]!.lineId = 'not-an-original-line'
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [unknown], []), { code: 'invalid_history' })
  const foreign = entry('1'); foreign.dispute.invoiceEvidenceHash = 'b'.repeat(64)
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [foreign], []), { code: 'invalid_history' })
  const currency = entry('1'); currency.dispute.currency = 'EUR'
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [currency], []), { code: 'invalid_history' })
})
test('backdating cannot borrow capacity restored by a later effective resolution', () => {
  const first = resolved(entry('60'), '3', '2026-11-07'), backdated = entry('50', '4', '2026-11-05')
  assert.equal(evaluateFinanceNativeDisputeHistory(invoice(), [first], []).disputedGross.amount, '0.00')
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [first, backdated], []), { code: 'capacity_exceeded' })
  backdated.dispute.effectiveDate = '2026-11-07'; backdated.recorded.event.effectiveAt = '2026-11-07T00:00:00.000Z'
  assert.equal(evaluateFinanceNativeDisputeHistory(invoice(), [first, backdated], []).disputedGross.amount, '50.00')
})
test('resolution before occurrence, duplicate record and duplicated commit sequence refuse', () => {
  const original = entry('10')
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [resolved(original, '3', '2026-11-01')], []),
    { code: 'invalid_history' })
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [original, original], []), { code: 'invalid_history' })
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [original, entry('5')], []), { code: 'invalid_history' })
})
test('retained known allocation splits cannot be silently relabelled by resolving a dispute', () => {
  const original = entry('10'), allocation: FinanceNativeDisputeAllocation = { id: randomUUID(), sequence: '3',
    effectiveAt: '2026-11-03T00:00:00.000Z', money: money('5'), disputedAmount: money('5'), reversal: null }
  assert.equal(evaluateFinanceNativeDisputeHistory(invoice(), [original], [allocation]).disputedGross.amount, '10.00')
  assert.throws(() => evaluateFinanceNativeDisputeHistory(invoice(), [resolved(original, '4')], [allocation]),
    { code: 'partition_conflict' })
  allocation.reversal = { sequence: '4', effectiveAt: '2026-11-04T00:00:00.000Z' }
  assert.equal(evaluateFinanceNativeDisputeHistory(invoice(), [resolved(original, '5', '2026-11-05')], [allocation])
    .disputedGross.amount, '0.00')
})
test('same-day dispute waits for issue and an earlier resolution cannot borrow a later reversal', () => {
  const originalInvoice = invoice(), sameDay = entry('10', '2', originalInvoice.issueDate)
  assert.throws(() => evaluateFinanceNativeDisputeHistory(originalInvoice, [sameDay], []), { code: 'invalid_history' })
  sameDay.recorded.event.effectiveAt = originalInvoice.issueEffectiveAt
  assert.equal(evaluateFinanceNativeDisputeHistory(originalInvoice, [sameDay], []).disputedGross.amount, '10.00')
  const allocation: FinanceNativeDisputeAllocation = { id: randomUUID(), sequence: '3',
    effectiveAt: '2026-11-03T12:00:00.000Z', money: money('5'), disputedAmount: money('5'),
    reversal: { sequence: '4', effectiveAt: '2026-11-03T12:00:00.000Z' } }
  assert.throws(() => evaluateFinanceNativeDisputeHistory(originalInvoice,
    [resolved(sameDay, '5', '2026-11-03')], [allocation]), { code: 'partition_conflict' })
})
test('unknown allocation partition remains eligible for an unresolved schedule, never inferred zero', () => {
  const allocation: FinanceNativeDisputeAllocation = { id: randomUUID(), sequence: '3',
    effectiveAt: '2026-11-03T00:00:00.000Z',
    money: money('5'), disputedAmount: null, reversal: null }
  assert.equal(evaluateFinanceNativeDisputeHistory(invoice(), [entry('10')], [allocation]).disputedGross.amount, '10.00')
  assert.equal(allocation.disputedAmount, null)
})
test('maximum 18-digit money preserves the final penny', () => {
  const large = invoice(), statement = entry('999999999999999999.99')
  large.gross = money('999999999999999999.99'); large.components = [part('999999999999999999.99')]
  assert.equal(evaluateFinanceNativeDisputeHistory(large, [statement], []).disputedGross.amount, '999999999999999999.99')
})
test('schedule adapter labels an exact-prefix derived zero and retains external uncertainty', () => {
  const prefix: FinanceNativeDisputePrefix = { invoiceIds: [invoiceId], history: [],
    invoices: [{ invoiceId, invoiceEvidenceHash, disputedGross: money('0'), activeDisputeIds: [] }], coverage: {
      ledgerId, organizationId: randomUUID(), teamId: randomUUID(), protocol: 'native-disputes-v1', state: 'complete',
      scope: 'recorded_native_only', origin: 'native_ledger_genesis', throughSequence: '3',
      knownThrough: '2026-11-08T10:00:00.000Z', effectiveThrough: '2026-11-08T10:00:00.000Z',
      externalDisputes: 'not_assessed', unrecordedDisputes: 'not_assessed', commitment: 'c'.repeat(64) } }
  const result = financeNativeDisputeScheduleProjection(prefix, { sourceId: 'native', generation: 'v1' })
  assert.equal(result.events[0]?.kind, 'dispute'); assert.equal(result.component.state, 'complete')
  assert.equal(result.evidence.externalDisputes, 'not_assessed')
  assert.deepEqual(result.component.eventIds, result.events.map(event => event.eventId))
})
