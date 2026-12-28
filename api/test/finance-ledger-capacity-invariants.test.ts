import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  FINANCE_CURRENCY_PRECISION,
  type FinanceCurrency,
} from '@nessie/schemas/finance-money'
import type { FinanceNativeEvent, FinanceNativeRefund } from '@nessie/schemas'
import type { GeneralLedgerReport } from '@nessie/schemas/finance-general-ledger'
import {
  financeMoneyFromMinorUnits,
  financeMoneyToMinorUnits,
} from '../src/services/finance-money/index.js'
import {
  assertFinanceNativeCapacityHistory,
  type FinanceNativeCapacityChange,
} from '../src/services/finance-native-allocation/history.js'
import type { Recorded } from '../src/services/finance-native-read/documents.js'
import type { RecordedAllocation } from '../src/services/finance-native-read/settlements.js'
import {
  formatLedgerMinorUnits,
  summarizeGeneralLedgerBalances,
  type GeneralLedgerAccountTotals,
} from '../src/services/finance-general-ledger/report.js'
import { balancedJournalUnits } from '../src/services/finance-general-ledger/write.js'
import { GeneralLedgerError } from '../src/services/finance-general-ledger/errors.js'
import { buildFinanceLedgerStatement } from '../src/services/finance-general-ledger-statements/statement.js'

/** Deterministic xorshift32 PRNG so property tests are fast and reproducible across CI runs. */
function makeRng(seed: number) {
  let state = seed >>> 0
  const nextU32 = () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return state >>> 0
  }
  const int = (min: number, max: number) => min + (nextU32() % (max - min + 1))
  const pick = <T,>(items: readonly T[]): T => items[nextU32() % items.length]!
  return { int, pick }
}

const ALL_CURRENCIES = Object.keys(FINANCE_CURRENCY_PRECISION) as FinanceCurrency[]

test('property-based bitemporal capacity segment tree matches brute-force 2D prefix oracle across 1,500 histories', () => {
  const rng = makeRng(0x5eed3003)
  const ledgerId = randomUUID()
  const source = { kind: 'settlement' as const, settlementId: randomUUID() }
  const dayStr = (d: number) => `2026-01-${String(d).padStart(2, '0')}`
  const makeEvent = (seq: number, date: string, kind: FinanceNativeEvent['kind']): FinanceNativeEvent => ({
    ledgerId,
    sequence: String(seq),
    operationId: randomUUID(),
    entityId: randomUUID(),
    kind,
    knownAt: '2026-01-31T00:00:00.000Z',
    effectiveAt: `${date}T00:00:00.000Z`,
  })

  type Effect = { seq: number; date: number; delta: bigint }
  const oracleValid = (effects: readonly Effect[], capacity: bigint): boolean => {
    const seqs = [...new Set(effects.map(e => e.seq))]
    const dates = [...new Set(effects.map(e => e.date))]
    for (const s of seqs) {
      for (const d of dates) {
        let sum = 0n
        for (const e of effects) {
          if (e.seq <= s && e.date <= d) sum += e.delta
        }
        if (sum < 0n || sum > capacity) return false
      }
    }
    return true
  }

  for (let trial = 0; trial < 1500; trial++) {
    const currency = rng.pick(['JPY', 'GBP', 'KWD', 'PLN'] as const)
    const capacity = BigInt(rng.int(5, 80))
    const original = financeMoneyFromMinorUnits(currency, capacity)
    const allocations: RecordedAllocation[] = []
    const refunds: Recorded<FinanceNativeRefund>[] = []
    const effects: Effect[] = []
    let seq = 0

    const existingSteps = rng.int(0, 8)
    for (let step = 0; step < existingSteps; step++) {
      const action = rng.int(0, 2)
      const unreversed = allocations.filter(a => a.reversal === null)
      if (action === 2 && unreversed.length > 0) {
        const target = rng.pick(unreversed)
        const allocDay = Number(target.value.effectiveDate.slice(-2))
        const revDay = rng.int(allocDay, 12)
        const nextEffects = [...effects, { seq: seq + 1, date: revDay, delta: -financeMoneyToMinorUnits(target.value.money) }]
        if (oracleValid(nextEffects, capacity)) {
          seq += 1
          target.reversal = {
            value: { id: randomUUID(), allocationId: target.value.id, effectiveDate: dayStr(revDay), reason: 'rev', operationId: randomUUID() },
            event: makeEvent(seq, dayStr(revDay), 'allocation.reverse'),
          }
          effects.push(nextEffects.at(-1)!)
        }
      } else {
        const amt = BigInt(rng.int(1, Number(capacity)))
        const effDay = rng.int(1, 12)
        const nextEffects = [...effects, { seq: seq + 1, date: effDay, delta: amt }]
        if (oracleValid(nextEffects, capacity)) {
          seq += 1
          const money = financeMoneyFromMinorUnits(currency, amt)
          if (action === 0) {
            allocations.push({
              value: { id: randomUUID(), ledgerId, source, invoiceId: randomUUID(), money, disputedAmount: null, effectiveDate: dayStr(effDay), operationId: randomUUID() },
              event: makeEvent(seq, dayStr(effDay), 'allocation.create'),
              reversal: null,
            })
          } else {
            refunds.push({
              value: { id: randomUUID(), ledgerId, source, money, refundedDate: dayStr(effDay), evidence: { kind: 'manual', sourceKey: randomUUID(), reference: 'ref', attachmentId: null }, operationId: randomUUID() },
              event: makeEvent(seq, dayStr(effDay), 'refund.record'),
            })
          }
          effects.push(nextEffects.at(-1)!)
        }
      }
    }

    const unreversed = allocations.filter(a => a.reversal === null)
    const kindPick = rng.int(0, 2)
    let pending: FinanceNativeCapacityChange
    let pendingEffect: Effect
    if (kindPick === 2 && unreversed.length > 0) {
      const target = rng.pick(unreversed)
      const allocDay = Number(target.value.effectiveDate.slice(-2))
      const revDay = rng.int(allocDay, 12)
      pending = { kind: 'reversal', allocationId: target.value.id, effectiveDate: dayStr(revDay) }
      pendingEffect = { seq: seq + 1, date: revDay, delta: -financeMoneyToMinorUnits(target.value.money) }
    } else {
      const amt = BigInt(rng.int(1, Number(capacity)))
      const effDay = rng.int(1, 12)
      pending = { kind: kindPick === 0 ? 'allocation' : 'refund', money: financeMoneyFromMinorUnits(currency, amt), effectiveDate: dayStr(effDay) }
      pendingEffect = { seq: seq + 1, date: effDay, delta: amt }
    }

    const expectedOk = oracleValid([...effects, pendingEffect], capacity)
    if (expectedOk) {
      assertFinanceNativeCapacityHistory(original, dayStr(1), allocations, refunds, pending)
    } else {
      assert.throws(
        () => assertFinanceNativeCapacityHistory(original, dayStr(1), allocations, refunds, pending),
        { code: 'capacity_exceeded' },
      )
    }
  }
})

test('property-based general ledger obeys double-entry, reversal involution, close immutability & accounting equation', () => {
  assert.throws(
    () => balancedJournalUnits('GBP', [
      { accountId: randomUUID(), side: 'debit', amount: '-10.00' },
      { accountId: randomUUID(), side: 'debit', amount: '20.00' },
      { accountId: randomUUID(), side: 'credit', amount: '10.00' },
    ]),
    (err: unknown) => err instanceof GeneralLedgerError && err.reason === 'invalid',
  )
  assert.throws(
    () => balancedJournalUnits('GBP', [
      { accountId: randomUUID(), side: 'debit', amount: '0.00' },
      { accountId: randomUUID(), side: 'credit', amount: '0.00' },
    ]),
    (err: unknown) => err instanceof GeneralLedgerError && err.reason === 'invalid',
  )

  const rng = makeRng(0x5eed4004)
  const kinds = ['asset', 'liability', 'equity', 'income', 'expense'] as const

  for (let trial = 0; trial < 300; trial++) {
    const currency = rng.pick(ALL_CURRENCIES)
    const precision = FINANCE_CURRENCY_PRECISION[currency]
    const accounts = kinds.flatMap((kind, kIdx) =>
      Array.from({ length: 2 }, (_, i) => ({
        id: randomUUID(),
        code: `${kIdx + 1}00${i}`,
        name: `${kind}_${i}`,
        kind,
      })),
    )
    type Entry = { date: string; seq: number; lines: { accountId: string; side: 'debit' | 'credit'; units: bigint }[] }
    const entries: Entry[] = []
    let seq = 0
    const closeDate = '2026-02-28'
    const postCount = rng.int(4, 14)

    for (let p = 0; p < postCount; p++) {
      const month = rng.int(1, 3)
      const day = rng.int(1, 28)
      const date = `2026-0${month}-${String(day).padStart(2, '0')}`
      const debitCount = rng.int(1, 3)
      const creditCount = rng.int(1, 3)
      const total = BigInt(rng.int(debitCount + creditCount, 50_000))
      const split = (n: number): bigint[] => {
        const parts: bigint[] = []
        let rem = total
        for (let i = 0; i < n - 1; i++) {
          const take = BigInt(rng.int(1, Number(rem - BigInt(n - 1 - i))))
          parts.push(take)
          rem -= take
        }
        parts.push(rem)
        return parts
      }
      const lines = [
        ...split(debitCount).map(units => ({ accountId: rng.pick(accounts).id, side: 'debit' as const, units })),
        ...split(creditCount).map(units => ({ accountId: rng.pick(accounts).id, side: 'credit' as const, units })),
      ]
      assert.equal(
        balancedJournalUnits(currency, lines.map(l => ({ accountId: l.accountId, side: l.side, amount: formatLedgerMinorUnits(l.units, precision) }))),
        total,
      )
      seq += 1
      entries.push({ date, seq, lines })

      if (rng.int(0, 3) === 0) {
        seq += 1
        entries.push({
          date,
          seq,
          lines: lines.map(l => ({ accountId: l.accountId, side: l.side === 'debit' ? 'credit' : 'debit', units: l.units })),
        })
      }
    }

    const computeReport = (from: string, until: string, throughSeq: number): GeneralLedgerReport => {
      const totals = new Map<string, GeneralLedgerAccountTotals>()
      for (const a of accounts) totals.set(a.id, { kind: a.kind, debit: 0n, credit: 0n, periodDebit: 0n, periodCredit: 0n })
      for (const e of entries) {
        if (e.seq > throughSeq || e.date > until) continue
        const inPeriod = e.date >= from
        for (const l of e.lines) {
          const t = totals.get(l.accountId)!
          if (l.side === 'debit') {
            t.debit += l.units
            if (inPeriod) t.periodDebit += l.units
          } else {
            t.credit += l.units
            if (inPeriod) t.periodCredit += l.units
          }
        }
      }
      const summary = summarizeGeneralLedgerBalances([...totals.values()], precision)
      return {
        organizationId: randomUUID(),
        teamId: randomUUID(),
        bookId: randomUUID(),
        currency,
        coverage: 'posted_journals',
        from,
        until,
        throughSequence: String(throughSeq),
        accounts: accounts.map(a => {
          const t = totals.get(a.id)!
          return {
            ...a,
            debit: formatLedgerMinorUnits(t.debit, precision),
            credit: formatLedgerMinorUnits(t.credit, precision),
            periodDebit: formatLedgerMinorUnits(t.periodDebit, precision),
            periodCredit: formatLedgerMinorUnits(t.periodCredit, precision),
          }
        }),
        ...summary,
      }
    }

    const closedStmtBefore = buildFinanceLedgerStatement(computeReport('2026-01-01', closeDate, seq))
    assert.equal(closedStmtBefore.trialBalance.debit, closedStmtBefore.trialBalance.credit)
    assert.equal(closedStmtBefore.balanceSheet.assets, closedStmtBefore.balanceSheet.liabilitiesAndEquity)
    assert.equal(closedStmtBefore.profitAndLoss.net, closedStmtBefore.balanceSheet.periodEarnings)

    seq += 1
    const marchAmt = BigInt(rng.int(100, 10_000))
    entries.push({
      date: '2026-03-15',
      seq,
      lines: [
        { accountId: accounts[0]!.id, side: 'debit', units: marchAmt },
        { accountId: accounts[6]!.id, side: 'credit', units: marchAmt },
      ],
    })
    const closedStmtAfter = buildFinanceLedgerStatement(computeReport('2026-01-01', closeDate, seq))
    assert.deepEqual(closedStmtAfter.trialBalance, closedStmtBefore.trialBalance)
    assert.deepEqual(closedStmtAfter.profitAndLoss, closedStmtBefore.profitAndLoss)
    assert.deepEqual(closedStmtAfter.balanceSheet, closedStmtBefore.balanceSheet)

    const fullStmt = buildFinanceLedgerStatement(computeReport('2026-02-01', '2026-03-31', seq))
    assert.equal(fullStmt.trialBalance.debit, fullStmt.trialBalance.credit)
    assert.equal(fullStmt.balanceSheet.assets, fullStmt.balanceSheet.liabilitiesAndEquity)
    assert.equal(fullStmt.profitAndLoss.net, fullStmt.balanceSheet.periodEarnings)
  }

  const tampered: GeneralLedgerReport = {
    organizationId: randomUUID(),
    teamId: randomUUID(),
    bookId: randomUUID(),
    currency: 'GBP',
    coverage: 'posted_journals',
    from: '2026-01-01',
    until: '2026-01-31',
    throughSequence: '1',
    accounts: [
      { id: randomUUID(), code: '1000', name: 'Bank', kind: 'asset', debit: '100.00', credit: '0.00', periodDebit: '100.00', periodCredit: '0.00' },
      { id: randomUUID(), code: '3000', name: 'Equity', kind: 'equity', debit: '0.00', credit: '99.00', periodDebit: '0.00', periodCredit: '99.00' },
    ],
    trialBalance: { debit: '100.00', credit: '99.00' },
    profitAndLoss: { income: '0.00', expense: '0.00', net: '0.00' },
    balanceSheet: { assets: '100.00', liabilities: '0.00', equity: '99.00', priorEarnings: '0.00', periodEarnings: '0.00' },
  }
  assert.throws(() => buildFinanceLedgerStatement(tampered), /Unbalanced general ledger statement/)
})
