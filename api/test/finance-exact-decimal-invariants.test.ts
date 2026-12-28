import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  FINANCE_CURRENCY_PRECISION,
  FINANCE_MONEY_POLICY_VERSION,
  type FinanceCurrency,
  type FinanceLineInput,
} from '@nessie/schemas/finance-money'
import {
  calculateFinanceInvoice,
  calculateFinanceLineCredit,
  financeMoneyFromMinorUnits,
  financeMoneyToMinorUnits,
} from '../src/services/finance-money/index.js'
import {
  DeCountryFinanceHandler,
  roundHalfUpMoney,
} from '../src/services/finance-country/index.js'
import { computeInvoiceOutputVat } from '../src/services/finance-country/period-and-fx.js'
import { runFinanceVerificationScript } from '../src/services/finance-cfo-sandbox/index.js'
import { financeRateBook } from '../src/services/finance-reporting/exchange.js'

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

test('exact decimal roundHalfUpMoney eliminates IEEE-754 Number.EPSILON and -0 bugs', () => {
  const cases: readonly [number, number, number][] = [
    [1.005, 2, 1.01],
    [1.255, 2, 1.26],
    [35.855, 2, 35.86],
    [1000.005, 2, 1000.01],
    [123456.785, 2, 123456.79],
    [-1.005, 2, -1.01],
    [-35.855, 2, -35.86],
    [-0.001, 2, 0],
    [-0, 2, 0],
    [2.5, 0, 3],
    [-2.5, 0, -3],
    [1.0005, 3, 1.001],
  ]
  for (const [value, decimals, expected] of cases) {
    const actual = roundHalfUpMoney(value, decimals)
    assert.equal(Object.is(actual, -0), false, `roundHalfUpMoney(${value}, ${decimals}) must not return -0`)
    assert.equal(actual, expected, `roundHalfUpMoney(${value}, ${decimals})`)
  }
  // Exact intermediate percentage math: 18.35 * 19 / 100 = 3.4865 -> 3.49 (exact, no float noise)
  assert.equal(
    computeInvoiceOutputVat({ netAmount: 18.35, vatRatePercent: 19, vatTreatment: 'domestic_standard' }, true, roundHalfUpMoney),
    3.49,
  )
  assert.equal(
    computeInvoiceOutputVat({ netAmount: 35.855, vatRatePercent: 100, vatTreatment: 'domestic_standard' }, true, roundHalfUpMoney),
    35.86,
  )
})

test('German §32a EStG 2026 calculation is exact and monotonically non-decreasing across all 5 zones', () => {
  const de = new DeCountryFinanceHandler()
  const calc = (gross: number) => de.calculateTaxSuite({
    countryCode: 'DE',
    taxYear: 2026,
    entityName: 'Exact GmbH',
    entityKind: 'company',
    vatRegistered: false,
    isSme: true,
    priorLossesBroughtForward: 0,
    invoices: [],
    receipts: [],
    employees: [{
      id: 'e1',
      name: 'Taxpayer',
      annualGrossSalary: gross,
      annualPaymentsCount: 12,
      isDirector: false,
      dependentsCount: 0,
      churchTaxOptIn: false,
    }],
  }).result.payroll.employees[0]!.incomeTax

  let previous = -1
  for (const gross of [
    0, 12_000, 15_600, 20_000, 22_500, 50_000, 88_000, 90_000, 120_000, 200_000, 300_000, 400_000,
  ]) {
    const tax = calc(gross)
    assert.ok(Number.isInteger(tax) && tax >= 0 && tax <= gross, `invalid DE tax ${tax} for gross ${gross}`)
    assert.ok(tax >= previous, `DE tax decreased from ${previous} to ${tax} at gross ${gross}`)
    previous = tax
  }
})

test('CFO verification runner performs exact decimal comparisons and deltas without float drift', () => {
  const res = runFinanceVerificationScript({
    name: 'Exact decimal assertions',
    countryCode: 'GB',
    taxYear: 2026,
    dataset: {
      countryCode: 'GB',
      taxYear: 2026,
      entityName: 'Decimal Co Ltd',
      entityKind: 'company',
      vatRegistered: true,
      isSme: true,
      priorLossesBroughtForward: 0,
      invoices: [],
      receipts: [],
      employees: [],
    },
    scriptText: [
      'assert 0.1 + 0.2 == 0.3',
      'assert round(35.855, 2) == 35.86',
      'assert round(1.255, 2) == 1.26',
      'assert 1000000000000.01 - 1000000000000 == 0.01',
      'assert 0.300001 ~= 0.3 tol 0.000001',
      'assert 0.300002 != 0.3 tol 0.000001',
    ].join('\n'),
  })
  assert.equal(res.passed, true, JSON.stringify(res.results))
  assert.equal(res.passedCount, 6)
  assert.equal(res.results[0]?.delta, 0)
  assert.equal(res.results[3]?.delta, 0)
})

test('property-based invoice & cumulative credit invariants hold across all 12 currencies', () => {
  const rng = makeRng(0x5eed1001)
  for (let trial = 0; trial < 300; trial++) {
    const currency = rng.pick(ALL_CURRENCIES)
    const lineCount = rng.int(1, 6)
    const lines: FinanceLineInput[] = []
    for (let i = 0; i < lineCount; i++) {
      const qty = `${rng.int(1, 50)}.${String(rng.int(0, 999999)).padStart(6, '0')}`
      const unitPrice = `${rng.int(1, 5000)}.${String(rng.int(0, 99999999)).padStart(8, '0')}`
      const discountPercent = `${rng.int(0, 50)}.${String(rng.int(0, 999999)).padStart(6, '0')}`
      const mode = rng.pick(['none', 'exclusive', 'inclusive'] as const)
      const tax: FinanceLineInput['tax'] = mode === 'none'
        ? { mode: 'none' }
        : mode === 'inclusive'
          ? { mode: 'inclusive', components: [{ componentId: 'vat', ratePercent: `${rng.int(1, 27)}` }] }
          : {
              mode: 'exclusive',
              components: Array.from({ length: rng.int(1, 3) }, (_, c) => ({
                componentId: `tax_${c}`,
                ratePercent: `${rng.int(1, 25)}.${String(rng.int(0, 99)).padStart(2, '0')}`,
              })),
            }
      lines.push({ lineId: `L${i}`, quantity: qty, unitPrice, discountPercent, tax })
    }
    const invoice = calculateFinanceInvoice({ policyVersion: FINANCE_MONEY_POLICY_VERSION, currency, lines })
    let sumNet = 0n
    let sumTax = 0n
    let sumGross = 0n
    for (const line of invoice.lines) {
      const net = financeMoneyToMinorUnits({ currency, amount: line.netAmount })
      const gross = financeMoneyToMinorUnits({ currency, amount: line.grossAmount })
      const tax = line.taxComponents.reduce(
        (acc, c) => acc + financeMoneyToMinorUnits({ currency, amount: c.amount }),
        0n,
      )
      assert.equal(net + tax, gross, `line conservation failed on trial ${trial}`)
      sumNet += net
      sumTax += tax
      sumGross += gross
    }
    assert.equal(sumNet, financeMoneyToMinorUnits({ currency, amount: invoice.netAmount }))
    assert.equal(sumTax, financeMoneyToMinorUnits({ currency, amount: invoice.taxAmount }))
    assert.equal(sumGross, financeMoneyToMinorUnits({ currency, amount: invoice.grossAmount }))
    assert.equal(sumNet + sumTax, sumGross)

    const targetLine = invoice.lines.find(l => financeMoneyToMinorUnits({ currency, amount: l.netAmount }) > 0n)
    if (!targetLine) continue
    const originalNet = financeMoneyToMinorUnits({ currency, amount: targetLine.netAmount })
    let creditedNet = 0n
    let creditedTaxes = targetLine.taxComponents.map(c => ({
      componentId: c.componentId,
      amount: financeMoneyFromMinorUnits(currency, 0n).amount,
    }))
    let steps = 0
    while (creditedNet < originalNet) {
      steps += 1
      const remaining = originalNet - creditedNet
      const maxChunk = remaining > 1000n ? 1000n : remaining
      const chunk = steps >= 5 || remaining <= 1n ? remaining : BigInt(rng.int(1, Number(maxChunk)))
      const credit = calculateFinanceLineCredit({
        policyVersion: FINANCE_MONEY_POLICY_VERSION,
        currency,
        originalLine: targetLine,
        creditedNetAmount: financeMoneyFromMinorUnits(currency, creditedNet).amount,
        creditedTaxComponents: creditedTaxes,
        netAmount: financeMoneyFromMinorUnits(currency, chunk).amount,
      })
      const stepNet = financeMoneyToMinorUnits({ currency, amount: credit.line.netAmount })
      const stepTax = credit.line.taxComponents.reduce(
        (acc, c) => acc + financeMoneyToMinorUnits({ currency, amount: c.amount }),
        0n,
      )
      assert.equal(stepNet + stepTax, financeMoneyToMinorUnits({ currency, amount: credit.line.grossAmount }))
      creditedNet = financeMoneyToMinorUnits({ currency, amount: credit.cumulativeNetAmount })
      const remNet = financeMoneyToMinorUnits({ currency, amount: credit.remainingNetAmount })
      assert.equal(creditedNet + remNet, originalNet)
      creditedTaxes = credit.cumulativeTaxComponents
    }
    for (let c = 0; c < targetLine.taxComponents.length; c++) {
      assert.equal(creditedTaxes[c]?.amount, targetLine.taxComponents[c]?.amount)
    }
  }
})

test('property-based FX rate book preserves sign symmetry, identity and revision precedence', () => {
  const rng = makeRng(0x5eed2002)
  for (let trial = 0; trial < 200; trial++) {
    const from = rng.pick(ALL_CURRENCIES)
    const to = rng.pick(ALL_CURRENCIES.filter(c => c !== from))
    const date = `2026-0${rng.int(1, 9)}-${String(rng.int(1, 28)).padStart(2, '0')}`
    const rateVal = `${rng.int(0, 50)}.${String(rng.int(1, 999999)).padStart(6, '0')}`
    const olderRateVal = `${rng.int(0, 50)}.${String(rng.int(1, 999999)).padStart(6, '0')}`
    const book = financeRateBook([
      { id: randomUUID(), from, to, date, rate: olderRateVal, source: 'old', revision: 1, supersedesId: null, recordedAt: '2026-01-01T00:00:00.000Z' },
      { id: randomUUID(), from, to, date, rate: rateVal, source: 'new', revision: 2, supersedesId: randomUUID(), recordedAt: '2026-01-02T00:00:00.000Z' },
    ])
    const units = BigInt(rng.int(1, 1_000_000))
    const pos = financeMoneyFromMinorUnits(from, units)
    const neg = financeMoneyFromMinorUnits(from, -units)
    const same = book.convert(pos, from, date)
    assert.equal(same.status, 'same_currency')
    assert.deepEqual(same.money, pos)
    const convPos = book.convert(pos, to, date)
    const convNeg = book.convert(neg, to, date)
    assert.equal(convPos.status, 'converted')
    assert.equal(convNeg.status, 'converted')
    assert.equal(convPos.rate.revision, 2)
    assert.equal(
      financeMoneyToMinorUnits(convPos.money),
      -financeMoneyToMinorUnits(convNeg.money),
      'FX conversion must be odd/sign-symmetric',
    )
  }
})
