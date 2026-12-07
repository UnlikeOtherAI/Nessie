import type { PayrollPeriod, Prisma } from '@prisma/client'
import { PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'
import type { PayrollCommand, PayrollLine } from '@nessie/schemas/finance-payroll-records'
import { requireIncluded } from './participation.js'
import { conflict, invalid, missing, payrollAmounts } from './records.js'

type Tx = Prisma.TransactionClient
type EntryCommand = Extract<PayrollCommand, { action: 'entry' }>
export async function entryTerm(tx: Tx, period: PayrollPeriod, employeeId: string, datedLines = false, allowStarter = false) {
  const { bookId } = period
  if (period.correctsPeriodId) {
    const original = await tx.payrollEntry.findUnique({ where: { bookId_periodId_employeeId: {
      bookId, periodId: period.correctsPeriodId, employeeId } }, select: { termId: true, slipDigest: true } })
    if (!original?.slipDigest) return missing()
    return original.termId
  }
  const employee = await tx.payrollEmployee.findFirst({ where: { bookId,
    employerId: period.employerId, id: employeeId }, select: { id: true } })
  if (!employee) return missing()
  const term = await tx.payrollTerm.findFirst({
    where: { bookId, employeeId, supersededAt: null, effectiveOn: { lte: period.endOn } },
    orderBy: { effectiveOn: 'desc' } })
  if (!term || term.currency !== period.currency) return invalid()
  if (!datedLines && term.effectiveOn > period.startOn) {
    // A provider can supply the agreed part-period pay for a starter. A mid-period contract change still needs dated lines.
    if (!allowStarter || await tx.payrollTerm.findFirst({ where: { bookId, employeeId, effectiveOn: { lt: term.effectiveOn } },
      select: { id: true } })) return invalid()
  }
  return term.id
}

export async function saveEntry(tx: Tx, period: PayrollPeriod, command: Omit<EntryCommand, 'lines'> & { lines: PayrollLine[] },
  source: Prisma.InputJsonObject = { kind: 'staff_entered' }) {
  if (period.status !== 'draft') return conflict()
  const { bookId } = period, { employeeId, sourceReference } = command
  const termId = await entryTerm(tx, period, employeeId,
    command.lines.length > 0 && command.lines.every(line => !!line.time), source.kind !== 'calculated')
  if (!period.correctsPeriodId) await requireIncluded(tx, period, employeeId, termId)
  if (!period.correctsPeriodId && await tx.payrollEntry.findFirst({ where: { bookId, employeeId,
    periodId: { not: period.id }, period: { employerId: period.employerId,
      correctsPeriodId: null, startOn: { lte: period.endOn },
      endOn: { gte: period.startOn } } }, select: { id: true } })) return conflict()
  const data = { termId, source, sourceReference, ...payrollAmounts(PayrollCurrencySchema.parse(period.currency),
    command.lines, !!period.correctsPeriodId) }
  const owner = { bookId, periodId: period.id, employeeId }
  const result = await tx.payrollEntry.upsert({ where: { bookId_periodId_employeeId: owner }, update: data,
    create: { ...owner, ...data } })
  await tx.payrollPeriod.update({ where: { id: period.id }, data: { version: { increment: 1 } } })
  return result.id
}
