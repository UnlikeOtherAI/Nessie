import { Prisma, type PayrollTimeDay, type PayrollPeriod } from '@prisma/client'
import {
  PayrollTimeHoursSchema,
  PayrollTimeLeaveSchema,
  PayrollTimeRatesSchema,
  type TimeHours,
  type TimeLeave,
} from '@nessie/schemas/finance-payroll-time'
import { conflict, invalid, missing, normalizePay } from '../finance-payroll/records.js'
import { PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'

export type Tx = Prisma.TransactionClient
export const isoDay = (date: Date) => date.toISOString().slice(0, 10)
export const timeHours = (day: PayrollTimeDay) => PayrollTimeHoursSchema.parse(day.hours)
export const timeLeave = (day: PayrollTimeDay) =>
  day.leave === null ? null : PayrollTimeLeaveSchema.parse(day.leave)
export const latestDays = async (tx: Tx, where: Prisma.PayrollTimeDayWhereInput) => {
  const days = await tx.payrollTimeDay.findMany({
    where,
    orderBy: [{ employeeId: 'asc' }, { workedOn: 'asc' }, { revision: 'desc' }],
    distinct: ['employeeId', 'workedOn'],
  })
  return days.filter((day) => day.state !== 'void')
}
export async function dayTerm(tx: Tx, period: PayrollPeriod, employeeId: string, date: Date) {
  if (!period.employerId || period.correctsPeriodId || date < period.startOn || date > period.endOn) return invalid()
  const term = await tx.payrollTerm.findFirst({
    where: { bookId: period.bookId, employeeId, supersededAt: null, employee: { employerId: period.employerId },
      effectiveOn: { lte: date } },
    orderBy: { effectiveOn: 'desc' },
    include: { timeRates: true },
  })
  if (!term || term.currency !== period.currency) return invalid()
  return term
}
export async function recordDay(
  tx: Tx,
  period: PayrollPeriod,
  employeeId: string,
  input: {
    date: string
    actorId: string
    hours: TimeHours
    leave?: TimeLeave | null
    source: Prisma.InputJsonObject
    importOnly?: boolean
  },
) {
  if (period.status !== 'draft') return conflict()
  const workedOn = new Date(input.date),
    { bookId, id: periodId } = period
  const term = await dayTerm(tx, period, employeeId, workedOn)
  const hours = PayrollTimeHoursSchema.parse(input.hours)
  const rates = term.timeRates[0] ? PayrollTimeRatesSchema.parse(term.timeRates[0].rates) : null
  if (!rates && (Number(hours.normalHours) || hours.extraHours.length || input.leave === undefined))
    return invalid()
  if (hours.extraHours.some((h) => !rates?.extra.some((r) => r.kind === h.kind))) return invalid()
  const where = { bookId, periodId, employeeId, workedOn }
  const last = await tx.payrollTimeDay.findFirst({ where, orderBy: { revision: 'desc' } })
  if (input.importOnly && last && last.state !== 'void') return conflict()
  const leave = input.leave === undefined ? last && timeLeave(last) : input.leave
  if (leave)
    normalizePay(PayrollCurrencySchema.parse(period.currency), PayrollTimeLeaveSchema.parse(leave).amount)
  return tx.payrollTimeDay.create({
    data: {
      ...where,
      actorId: input.actorId,
      hours,
      termId: term.id,
      leave: leave ?? Prisma.DbNull,
      state: 'entered',
      revision: (last?.revision ?? 0) + 1,
      source: input.source,
    },
  })
}
export async function nextDay(
  tx: Tx,
  day: PayrollTimeDay,
  state: 'entered' | 'confirmed' | 'approved' | 'void',
  actorId: string,
  termId = day.termId,
) {
  const { bookId, periodId, employeeId, workedOn } = day
  return tx.payrollTimeDay.create({
    data: {
      bookId,
      periodId,
      employeeId,
      workedOn,
      termId,
      actorId,
      state,
      hours: timeHours(day),
      leave: timeLeave(day) ?? Prisma.DbNull,
      source: { previous: day.id },
      revision: day.revision + 1,
    },
  })
}
export async function writeImportedHours(
  tx: Tx,
  input: {
    bookId: string
    periodId: string
    employeeId: string
    actorId: string
    date: string
    normalHours: string
    extraHours?: TimeHours['extraHours']
    importId: string
    filename: string
    row: number
  },
) {
  const period = await tx.payrollPeriod.findFirst({ where: { bookId: input.bookId, id: input.periodId } })
  if (!period) return missing()
  const day = await recordDay(tx, period, input.employeeId, {
    actorId: input.actorId,
    date: input.date,
    hours: { normalHours: input.normalHours, extraHours: input.extraHours ?? [] },
    source: { importId: input.importId, filename: input.filename, row: input.row },
    importOnly: true,
  })
  await tx.payrollPeriod.update({ where: { id: period.id }, data: { version: { increment: 1 } } })
  return day.id
}
export async function undoImportedHours(
  tx: Tx,
  input: { bookId: string; revisionId: string; actorId: string },
) {
  const day = await tx.payrollTimeDay.findFirst({
    where: { bookId: input.bookId, id: input.revisionId },
    include: { period: true },
  })
  if (
    !day ||
    day.period.status !== 'draft' ||
    day.state !== 'entered' ||
    !day.source ||
    typeof day.source !== 'object' ||
    !('filename' in day.source)
  )
    return conflict()
  const { bookId, periodId, employeeId, workedOn } = day
  if (
    await tx.payrollTimeDay.findFirst({
      where: { bookId, periodId, employeeId, workedOn, revision: { gt: day.revision } },
    })
  )
    return conflict()
  await nextDay(tx, day, 'void', input.actorId)
  await tx.payrollPeriod.update({ where: { id: periodId }, data: { version: { increment: 1 } } })
}
