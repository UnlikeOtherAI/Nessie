import type { PayrollPeriod, PayrollTimeDay } from '@prisma/client'
import {
  PayrollCurrencySchema,
  PAYROLL_PRECISION,
  PayrollEntrySchema,
  type PayrollCurrency,
  type PayrollLine,
} from '@nessie/schemas/finance-payroll-records'
import { PayrollTimeRatesSchema, type TimeLineSource } from '@nessie/schemas/finance-payroll-time'
import { decimalUnits, formatFinanceUnits } from '../finance-money/exact.js'
import { saveEntry } from '../finance-payroll/entries.js'
import { conflict, digest, normalizePay, PayrollError } from '../finance-payroll/records.js'
import { dayTerm, isoDay, latestDays, nextDay, timeHours, timeLeave, type Tx } from './days.js'

export function hourlyAmount(hours: string, rate: string, currency: PayrollCurrency) {
  const divisor = 10n ** BigInt(10 - PAYROLL_PRECISION[currency])
  return formatFinanceUnits(
    PAYROLL_PRECISION[currency],
    (decimalUnits(hours, 2) * decimalUnits(rate, 8) + divisor / 2n) / divisor,
  )
}

async function earnings(tx: Tx, period: PayrollPeriod, days: PayrollTimeDay[]) {
  const currency = PayrollCurrencySchema.parse(period.currency),
    lines: PayrollLine[] = []
  if (!days.length) return lines
  const entryTerm = await dayTerm(tx, period, days[0]!.employeeId, period.endOn)
  for (const day of days) {
    const term = await dayTerm(tx, period, day.employeeId, day.workedOn)
    if (day.termId !== term.id) return conflict()
    const rates = term.timeRates[0] && PayrollTimeRatesSchema.parse(term.timeRates[0].rates)
    const { normalHours, extraHours } = timeHours(day),
      leave = timeLeave(day)
    if (entryTerm.departmentId !== term.departmentId &&
      (leave || Number(normalHours) || extraHours.some(h => Number(h.hours)))) {
      throw new PayrollError('time_department_change')
    }
    const date = isoDay(day.workedOn)
    const push = (source: Omit<TimeLineSource, 'revisionId' | 'termId' | 'date'>, amount: string) => {
      lines.push({
        kind: 'earning',
        label: date + ' · ' + source.category,
        amount,
        time: { revisionId: day.id, termId: term.id, date, ...source },
      })
    }
    for (const { kind, hours, rate } of [
      { kind: 'Normal hours', hours: normalHours, rate: rates?.normal },
      ...extraHours.map((h) => ({ ...h, rate: rates?.extra.find((r) => r.kind === h.kind)?.rate })),
    ]) {
      if (!Number(hours)) continue
      if (rate === undefined) return conflict()
      push(
        { unit: 'hour', category: kind, quantity: hours, rate, providerReference: null },
        hourlyAmount(hours, rate, currency),
      )
    }
    if (leave)
      push(
        {
          unit: 'day',
          category: leave.effect === 'paid' ? 'Paid leave' : 'Unpaid leave',
          quantity: leave.days,
          rate: null,
          providerReference: leave.source,
        },
        normalizePay(currency, leave.amount),
      )
  }
  return lines
}
export async function prepareTime(tx: Tx, period: PayrollPeriod, employeeId: string, actorId: string) {
  const where = { bookId: period.bookId, periodId: period.id, employeeId }
  const days = await latestDays(tx, where)
  if (!days.length) return conflict()
  const existing = await tx.payrollEntry.findFirst({ where })
  if (existing && PayrollEntrySchema.shape.source.parse(existing.source).kind !== 'staff_entered')
    return conflict()
  const retained = existing
    ? PayrollEntrySchema.shape.lines.parse(existing.lines).filter((line) => !line.time)
    : []
  const approved = []
  for (const day of days)
    approved.push(day.state === 'approved' ? day : await nextDay(tx, day, 'approved', actorId))
  const lines = [...retained, ...(await earnings(tx, period, approved))]
  if (!lines.length && !existing) {
    await tx.payrollPeriod.update({ where: { id: period.id }, data: { version: { increment: 1 } } })
    return approved[0]!.id
  }
  if (!lines.length) return conflict()
  return saveEntry(tx, period, {
    action: 'entry',
    periodId: period.id,
    employeeId,
    version: period.version,
    sourceReference: existing?.sourceReference ?? 'Approved time',
    lines,
  })
}
/** A run may be sent only with the latest approved days and dated, unmodified time lines. */
export async function checkPreparedTime(tx: Tx, period: PayrollPeriod) {
  const days = await latestDays(tx, { bookId: period.bookId, periodId: period.id })
  if (!days.length) return
  if (days.some((day) => day.state !== 'approved')) return conflict()
  const grouped = new Map<string, PayrollTimeDay[]>()
  for (const day of days) {
    const group = grouped.get(day.employeeId) ?? []
    group.push(day)
    grouped.set(day.employeeId, group)
  }
  for (const [employeeId, rows] of grouped) {
    const entry = await tx.payrollEntry.findFirst({
      where: { bookId: period.bookId, periodId: period.id, employeeId },
    })
    const actual = entry ? PayrollEntrySchema.shape.lines.parse(entry.lines).filter((line) => line.time) : []
    if (digest(actual) !== digest(await earnings(tx, period, rows))) return conflict()
  }
}
