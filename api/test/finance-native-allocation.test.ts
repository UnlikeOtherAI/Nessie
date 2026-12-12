import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, FinanceNativeAllocationCreateSchema,
  FinanceNativeAllocationReverseSchema, FinanceNativeRefundRecordSchema,
  type FinanceNativeEvent, type FinanceNativeRefund } from '@nessie/schemas'
import type { Recorded } from '../src/services/finance-native-read/documents.js'
import type { RecordedAllocation } from '../src/services/finance-native-read/settlements.js'
import { assertFinanceNativeCapacityHistory } from '../src/services/finance-native-allocation/history.js'
import { allocateFinanceNativeSource, reverseFinanceNativeAllocation,
  recordFinanceNativeRefund } from '../src/services/finance-native-allocation/index.js'

const ledgerId = randomUUID(), source = { kind: 'settlement' as const, settlementId: randomUUID() }
const money = (amount: string, currency: 'GBP' | 'KWD' = 'GBP') => ({ currency, amount })
const event = (sequence: number, effectiveDate: string, kind: FinanceNativeEvent['kind']): FinanceNativeEvent => ({
  ledgerId, sequence: String(sequence), operationId: randomUUID(), entityId: randomUUID(), kind,
  knownAt: '2026-11-08T00:00:00.000Z', effectiveAt: effectiveDate + 'T00:00:00.000Z' })
const allocation = (amount: string, date = '2026-01-01', sequence = 1): RecordedAllocation => ({
  value: { id: randomUUID(), ledgerId, source, invoiceId: randomUUID(), money: money(amount),
    disputedAmount: null, effectiveDate: date, operationId: randomUUID() },
  event: event(sequence, date, 'allocation.create'), reversal: null })
const reversed = (item: RecordedAllocation, date = '2026-01-03', sequence = 2): RecordedAllocation => ({
  ...item, reversal: { value: { id: randomUUID(), allocationId: item.value.id, effectiveDate: date,
    reason: 'Observed correction', operationId: randomUUID() }, event: event(sequence, date, 'allocation.reverse') } })
const refund = (amount: string, date: string, sequence: number): Recorded<FinanceNativeRefund> => ({
  value: { id: randomUUID(), ledgerId, source, money: money(amount), refundedDate: date,
    evidence: { kind: 'manual', sourceKey: randomUUID(), reference: 'Observed outflow', attachmentId: null },
    operationId: randomUUID() }, event: event(sequence, date, 'refund.record') })
const check = (items: RecordedAllocation[], refunds: Recorded<FinanceNativeRefund>[], amount: string,
  date = '2026-01-03', capacity = '100.00') => assertFinanceNativeCapacityHistory(money(capacity),
  '2026-01-01', items, refunds, { kind: 'allocation', money: money(amount), effectiveDate: date })

test('a reversed source cannot be spent before reversal even when its current balance is sufficient', () => {
  const item = reversed(allocation('100.00'))
  assert.throws(() => check([item], [], '100.00', '2026-01-02'), { code: 'capacity_exceeded' })
  check([item], [], '100.00', '2026-01-03')
  assert.throws(() => assertFinanceNativeCapacityHistory(money('100.00'), '2026-01-01', [item], [],
    { kind: 'refund', money: money('100.00'), effectiveDate: '2026-01-02' }), { code: 'capacity_exceeded' })
})
test('a later allocation constrains a backdated refund; refunds never enter a destination balance', () => {
  const item = allocation('80.00', '2026-01-03')
  assert.throws(() => assertFinanceNativeCapacityHistory(money('100.00'), '2026-01-01', [item], [],
    { kind: 'refund', money: money('30.00'), effectiveDate: '2026-01-02' }), { code: 'capacity_exceeded' })
  assertFinanceNativeCapacityHistory(money('100.00'), '2026-01-01', [item], [],
    { kind: 'refund', money: money('20.00'), effectiveDate: '2026-01-02' })
})
test('full inverse restores once at the original amount, including exact large money and unknown dispute partition', () => {
  const item = allocation('123456789012345678.12')
  assertFinanceNativeCapacityHistory(item.value.money, '2026-01-01', [item], [],
    { kind: 'reversal', allocationId: item.value.id, effectiveDate: '2026-01-01' })
  assert.equal(item.value.disputedAmount, null)
  assert.equal(item.reversal, null)
  assert.throws(() => assertFinanceNativeCapacityHistory(item.value.money, '2026-01-01', [reversed(item)], [],
    { kind: 'reversal', allocationId: item.value.id, effectiveDate: '2026-01-03' }), { code: 'already_reversed' })
  assert.throws(() => assertFinanceNativeCapacityHistory(money('100.00'), '2026-01-01', [], [],
    { kind: 'reversal', allocationId: item.value.id, effectiveDate: '2026-01-03' }), { code: 'source_not_found' })
})
test('all retained known prefixes are checked even when a later backdated reversal repairs the current total', () => {
  const first = reversed(allocation('100.00'), '2026-01-02', 3)
  const second = allocation('100.00', '2026-01-02', 2)
  check([first, second], [], '0.01', '2026-01-04', '200.00')
  assert.throws(() => check([first, second], [], '0.01'), { code: 'invalid_history' })
})
test('historical refund and currency/date corruption refuse rather than clamp', () => {
  assert.throws(() => check([], [refund('100.00', '2026-01-02', 1)], '0.01'), { code: 'capacity_exceeded' })
  assert.throws(() => check([allocation('1.00', '2025-12-31')], [], '0.01'), { code: 'invalid_history' })
  assert.throws(() => check([], [], '0.01', '2025-12-31'), { code: 'invalid_effective_date' })
  assertFinanceNativeCapacityHistory(money('1.001', 'KWD'), '2026-01-01', [], [],
    { kind: 'refund', money: money('1.001', 'KWD'), effectiveDate: '2026-01-01' })
  assert.throws(() => assertFinanceNativeCapacityHistory(money('1.001', 'KWD'), '2026-01-01', [], [],
    { kind: 'refund', money: money('1.00'), effectiveDate: '2026-01-01' }), { code: 'incompatible_scope' })
})

/** Independent small-integer oracle enumerates both time axes without the production prefix tree. */
test('bounded exhaustive oracle checks every known/effective prefix for backdated allocation/refund/reversal', () => {
  for (let original = 1; original <= 6; original++) for (let used = 1; used <= original; used++)
    for (let requested = 1; requested <= 6; requested++) for (const reversedAt of [null, 1, 2, 3])
      for (const requestedAt of [1, 2, 3]) {
        const decimal = (units: number) => '0.' + String(units).padStart(2, '0')
        const date = (day: number) => '2026-01-0' + day
        const item = allocation(decimal(used))
        const items = [reversedAt === null ? item : reversed(item, date(reversedAt))]
        const effects = [{ seq: 1, date: 1, amount: used },
          ...(reversedAt === null ? [] : [{ seq: 2, date: reversedAt, amount: -used }]),
          { seq: 3, date: requestedAt, amount: requested }]
        const valid = [1, 2, 3].every(seq => [1, 2, 3].every(day => {
          const consumed = effects.filter(effect => effect.seq <= seq && effect.date <= day)
            .reduce((sum, effect) => sum + effect.amount, 0)
          return consumed >= 0 && consumed <= original
        }))
        for (const kind of ['allocation', 'refund'] as const) {
          const work = () => assertFinanceNativeCapacityHistory(money(decimal(original)), date(1), items, [],
            { kind, money: money(decimal(requested)), effectiveDate: date(requestedAt) })
          if (valid) work()
          else assert.throws(work, { code: 'capacity_exceeded' })
        }
      }
})

test('strict commands exclude partial inverses, authority flags, coercion and payment execution', () => {
  const base = { contractVersion: 1, ledgerId, key: randomUUID(), expectedThroughSequence: '1' }
  const request = { ...base, allocationId: randomUUID(), source, invoiceId: randomUUID(), money: money('1.00'),
    effectiveDate: '2026-01-01', disputedAmount: null }
  assert.equal(FinanceNativeAllocationCreateSchema.safeParse(request).success, true)
  for (const extra of [{ bankExecute: true }, { authority: true }, { expectedThroughSequence: 1 },
    { money: money('1.001') }, { disputedAmount: money('1.01') }])
    assert.equal(FinanceNativeAllocationCreateSchema.safeParse({ ...request, ...extra }).success, false)
  const inverse = { ...base, reversalId: randomUUID(), allocationId: request.allocationId,
    effectiveDate: '2026-01-01', reason: 'Full reversal' }
  assert.equal(FinanceNativeAllocationReverseSchema.safeParse({ ...inverse, money: money('0.50') }).success, false)
  const observed = { ...base, refundId: randomUUID(), source, money: money('1.00'), refundedDate: '2026-01-01',
    evidence: { kind: 'manual', sourceKey: randomUUID(), reference: 'Observed outflow', attachmentId: null } }
  assert.equal(FinanceNativeRefundRecordSchema.safeParse({ ...observed, execute: true }).success, false)
})
test('all actual writers refuse serialized human/service authority before source I/O', async () => {
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: 'human', roles: ['owner'] },
    tenant: { organizationId: ledgerId, teamId: ledgerId }, actionContext: { requestId: 'allocation-boundary' } })
  const db = new Proxy({}, { get: () => { throw Error('Original authority must precede I/O') } }) as PrismaClient
  const base = { contractVersion: 1, ledgerId, key: randomUUID(), expectedThroughSequence: '1' }
  const requests = [[allocateFinanceNativeSource, { ...base, allocationId: randomUUID(), source,
    invoiceId: randomUUID(), money: money('1.00'), effectiveDate: '2026-01-01', disputedAmount: null }],
  [reverseFinanceNativeAllocation, { ...base, reversalId: randomUUID(), allocationId: randomUUID(),
    effectiveDate: '2026-01-01', reason: 'Full reversal' }],
  [recordFinanceNativeRefund, { ...base, refundId: randomUUID(), source, money: money('1.00'),
    refundedDate: '2026-01-01', evidence: { kind: 'manual', sourceKey: randomUUID(),
      reference: 'Observed refund', attachmentId: null } }]] as const
  for (const [writer, command] of requests) {
    await assert.rejects(writer(db, JSON.parse(JSON.stringify(actor)), command), { reason: 'authority_denied' })
    await assert.rejects(writer(db, { ...actor, actor: { actorType: 'service', actorId: 'fake' } }, command),
      { reason: 'scope_not_found' })
  }
})
