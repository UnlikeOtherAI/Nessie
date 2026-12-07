import { createHash } from 'node:crypto'
import type { PayrollEntry as Entry, PayrollPeriod as Period, PayrollTerm as Term } from '@prisma/client'
import { canonicalExecutorJson } from '@nessie/schemas'
import { FinanceAmountSchema } from '@nessie/schemas/finance-money'
import { PayrollCurrencySchema, PAYROLL_PRECISION, type PayrollCurrency, PayrollEntrySchema, PayrollPayslipSchema,
  PayrollPeriodSchema,
  type PayrollLine } from '@nessie/schemas/finance-payroll-records'
import { decimalUnits, formatFinanceUnits } from '../finance-money/exact.js'

<<<<<<< HEAD
type PayrollFailure = 'not_found' | 'incomplete' | 'exclusion_has_time' | 'invalid' | 'conflict' | 'integrity' | 'second_approver' | 'time_department_change' | 'own_payslip'
=======
type PayrollFailure = 'not_found' | 'invalid' | 'conflict' | 'integrity' | 'second_approver' | 'time_department_change' | 'member_linked'
>>>>>>> 04fbd2be89 (Enforce one payroll member per employer and verify roster authority)
export class PayrollError extends Error {
  constructor(readonly reason: PayrollFailure) { super(reason) }
}
export const missing = (): never => { throw new PayrollError('not_found') }
export const conflict = (): never => { throw new PayrollError('conflict') }
export const invalid = (): never => { throw new PayrollError('invalid') }
export const digest = (value: unknown) => createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')
const day = (value: Date) => value.toISOString().slice(0, 10)
const unitsOf = (currency: PayrollCurrency, amount: string) => {
  if (!FinanceAmountSchema.safeParse(amount).success ||
    (amount.split('.')[1]?.length ?? 0) > PAYROLL_PRECISION[currency]) return invalid()
  return decimalUnits(amount, PAYROLL_PRECISION[currency])
}
export const normalizePay = (currency: PayrollCurrency, amount: string) =>
  formatFinanceUnits(PAYROLL_PRECISION[currency], unitsOf(currency, amount))
export function payrollAmounts(currency: PayrollCurrency, supplied: PayrollLine[], adjustment: boolean) {
  let earnings = 0n, deductions = 0n, liabilities = 0n
  const lines = supplied.map(({ kind, label, amount, time }) => {
    const units = unitsOf(currency, amount)
    if (!adjustment && units < 0n && kind !== 'deduction') invalid()
    if (kind === 'earning') earnings += units
    else if (kind === 'deduction') deductions += units
    else liabilities += units
    return { kind, label, ...(time && { time }), amount: formatFinanceUnits(PAYROLL_PRECISION[currency], units) }
  })
  if (!adjustment && deductions > earnings) invalid()
  return { lines, gross: formatFinanceUnits(PAYROLL_PRECISION[currency], earnings),
    net: formatFinanceUnits(PAYROLL_PRECISION[currency], earnings - deductions),
    employerLiability: formatFinanceUnits(PAYROLL_PRECISION[currency], liabilities) }
}
export const termRecord = (term: Term) => {
  const currency = PayrollCurrencySchema.parse(term.currency)
  return { id: term.id, effectiveOn: day(term.effectiveOn), jobTitle: term.jobTitle, country: term.country,
    frequency: term.frequency, currency, basePay: normalizePay(currency, term.basePay.toFixed()) }
}
export const periodRecord = (p: Period) => PayrollPeriodSchema.parse({ id: p.id,
  ...(p.employerId && { employerId: p.employerId }), version: p.version, status: p.status,
  startOn: day(p.startOn), endOn: day(p.endOn), payOn: day(p.payOn),
  ...(p.taxPayOn && { taxPayOn: day(p.taxPayOn) }), currency: p.currency,
  correctsPeriodId: p.correctsPeriodId, reason: p.reason })
export function entryRecord(e: SlipEntry, period: Period) {
  const currency = PayrollCurrencySchema.parse(period.currency)
  const amount = (value: typeof e.net) => normalizePay(currency, value.toFixed())
  const entry = PayrollEntrySchema.parse({ id: e.id, employeeNumber: e.term.employee.employeeNumber,
    employeeId: e.employeeId, termId: e.termId, source: e.source, lines: e.lines,
    sourceReference: e.sourceReference, gross: amount(e.gross), net: amount(e.net),
      employerLiability: amount(e.employerLiability) })
  const totals = payrollAmounts(currency, entry.lines, !!period.correctsPeriodId)
  if (totals.gross !== entry.gross || totals.net !== entry.net || totals.employerLiability !== entry.employerLiability)
    throw new PayrollError('integrity')
  return entry
}
export type SlipEntry = Entry & { term: Term & { employee: { employeeNumber: string } } }
export const slipInclude = { term: { include: { employee: { select: { employeeNumber: true } } } } } as const
export const payslip = (entry: SlipEntry, period: Period) => PayrollPayslipSchema.parse({
  schemaVersion: 1, employeeNumber: entry.term.employee.employeeNumber, period: periodRecord(period),
  term: termRecord(entry.term), entry: entryRecord(entry, period),
    basis: PayrollEntrySchema.shape.source.parse(entry.source).kind,
})
