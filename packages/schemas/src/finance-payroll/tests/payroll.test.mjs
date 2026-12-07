import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { calculatePayroll } from '../index.ts'

const history = { taxYearStart: '2026-04-06', taxablePay: '0', taxPaid: '0' }
const base = {
  country: 'GB', currency: 'GBP', payDate: '2026-04-06', frequency: 'weekly',
  taxJurisdiction: 'England', taxCode: '1257L', taxBasis: 'cumulative', nicCategory: 'A',
  employment: 'nonDirector', payComposition: 'ordinaryCashOnly', deductions: 'payeAndClass1Only',
  grossPay: '1000.00', yearToDateBeforePayment: history,
}

function cases(fileName) {
  const [header, ...rows] = readFileSync(new URL(fileName, import.meta.url), 'utf8').trim().split('\n')
  const fields = header.split(',')
  return rows.map(row => Object.fromEntries(row.split(',').map((value, index) => [fields[index], value])))
}

function calculate(input) {
  const result = calculatePayroll({ ...base, ...input })
  assert.equal(result.status, 'calculated', JSON.stringify(result))
  return result
}

function payDate(period, frequency) {
  const date = new Date('2026-04-06')
  if (frequency === 'monthly') date.setUTCMonth(date.getUTCMonth() + Number(period) - 1)
  else date.setUTCDate(date.getUTCDate() + 7 * (Number(period) - 1))
  return date.toISOString().slice(0, 10)
}

test('HMRC 2026–27 PAYE developer examples, all three workbooks', () => {
  const rows = cases('hmrc-paye.csv')
  assert.equal(rows.length, 168)
  for (const row of rows) {
    const jurisdictions = row.jurisdiction === 'England' ? ['England', 'NorthernIreland'] : [row.jurisdiction]
    for (const taxJurisdiction of jurisdictions) {
      const result = calculate({
        frequency: row.frequency, payDate: payDate(row.period, row.frequency), grossPay: row.gross,
        taxCode: row.code, taxBasis: row.basis, taxJurisdiction,
        yearToDateBeforePayment: { ...history, taxablePay: row.priorPay, taxPaid: row.priorTax },
      })
      assert.equal(result.paye, row.paye, [taxJurisdiction, row.sheet, row.row].join(' '))
      assert.equal(result.period, Number(row.period))
    }
  }
})

test('HMRC 2026–27 standard, Freeport and Investment Zone NIC, all weekly and monthly cases', () => {
  const rows = cases('hmrc-nic.csv')
  assert.equal(rows.length, 448)
  for (const row of rows) {
    const result = calculate({ nicCategory: row.category, frequency: row.frequency, grossPay: row.gross })
    assert.deepEqual([result.employeeNIC, result.employerNIC], [row.employee, row.employer],
      [row.category, row.row].join(' '))
  }
})

test('cash pay reconciles and actual capped PAYE is carried to the next payment', () => {
  const first = calculate({ grossPay: '100.01', taxCode: 'K2000' })
  assert.deepEqual(first, {
    status: 'calculated', policyVersion: 'gb-paye-nic-2026-27-v1', currency: 'GBP', period: 1,
    grossPay: '100.01', paye: '50.00', employeeNIC: '0.00', employerNIC: '0.60',
    netPay: '50.01', employerCost: '100.61', payeLimitApplied: true,
    yearToDate: { ...history, taxablePay: '100.01', taxPaid: '50.00' },
  })
  const next = calculate({ taxCode: 'NT', payDate: '2026-04-13', yearToDateBeforePayment: first.yearToDate })
  assert.equal(next.paye, '-50.00')
  assert.equal(next.netPay, '991.34')
  const isolated = calculate({
    taxCode: 'NT', taxBasis: 'week1Month1', payDate: '2026-04-13', yearToDateBeforePayment: first.yearToDate,
  })
  assert.equal(isolated.paye, '0.00')
  assert.equal(isolated.yearToDate.taxPaid, '50.00')
})

test('uses the tax date and HMRC pay periods across calendar boundaries', () => {
  for (const [payDate, period] of [['2026-05-05', 1], ['2026-05-06', 2], ['2027-01-05', 9], ['2027-04-05', 12]]) {
    assert.equal(calculate({ payDate, frequency: 'monthly' }).period, period)
  }
  assert.equal(calculate({ payDate: '2027-04-04' }).period, 52)
})

test('refuses unsupported cases and out-of-contract money without returning amounts', () => {
  for (const [input, reason] of [
    [{ country: 'XX' }, 'unsupported_country'], [{ payDate: '2026-04-05' }, 'unsupported_pay_date'],
    [{ payDate: '2027-04-06' }, 'unsupported_pay_date'], [{ payDate: '2027-04-05' }, 'unsupported_week_53'],
    [{ frequency: 'fortnightly' }, 'unsupported_frequency'], [{ payDate: '2026-02-30' }, 'invalid_input'],
    [{ employment: 'director' }, 'unsupported_employment'], [{ nicCategory: 'X' }, 'unsupported_nic_category'],
    [{ payComposition: 'benefitsInKind' }, 'unsupported_pay_composition'], [{ deductions: 'studentLoan' }, 'unsupported_deductions'],
    [{ taxJurisdiction: 'Scotland' }, 'unsupported_tax_code'], [{ taxCode: 'SNT' }, 'unsupported_tax_code'],
    [{ taxCode: 'constructor' }, 'unsupported_tax_code'], [{ taxCode: '1257L\n' }, 'unsupported_tax_code'],
    [{ grossPay: '20.001' }, 'invalid_input'], [{ grossPay: 100 }, 'invalid_input'],
    [{ grossPay: '-1' }, 'invalid_input'], [{ grossPay: '0.00' }, 'invalid_input'], [{ currency: 'EUR' }, 'unsupported_currency'],
    [{ yearToDateBeforePayment: undefined }, 'invalid_input'], [{ employeeName: 'example' }, 'invalid_input'],
    [{ yearToDateBeforePayment: { ...history, taxYearStart: '2025-04-06' } }, 'history_tax_year_mismatch'],
    [{ yearToDateBeforePayment: { ...history, taxPaid: '100' } }, 'invalid_history'],
    [{ grossPay: '999999999999999999.99' }, 'amount_out_of_range'],
  ]) {
    assert.deepEqual(calculatePayroll({ ...base, ...input }), { status: 'unsupported', reason })
  }
})
