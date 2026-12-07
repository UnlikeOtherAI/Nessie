import { Prisma, type PayrollPeriod } from '@prisma/client'
import type { PayrollCommand } from '@nessie/schemas/finance-payroll-records'
import { conflict } from './records.js'

type Tx = Prisma.TransactionClient
type Deferred = { periodId: string; employeeId: string; employeeNumber: string; payslipName: string | null;
  employerId: string; currency: string; startOn: string; endOn: string }

export async function deferredPayroll(tx: Tx, bookId: string, periodId?: string) {
  return tx.$queryRaw<Deferred[]>`
    WITH decisions AS (
      SELECT DISTINCT ON (m.result_id, m.command->>'employeeId') m.result_id, m.command, m.action
      FROM payroll_mutations m WHERE m.book_id = ${bookId}::uuid AND m.action IN ('participation','roster_change')
        ${periodId ? Prisma.sql`AND m.result_id = ${periodId}::uuid` : Prisma.empty}
      ORDER BY m.result_id, m.command->>'employeeId', (m.command->>'version')::int DESC
    )
    SELECT p.id AS "periodId", p.employer_id AS "employerId", p.currency,
      p.start_on::text AS "startOn", p.end_on::text AS "endOn", d.command->>'employeeId' AS "employeeId",
      d.command->>'employeeNumber' AS "employeeNumber", d.command->>'payslipName' AS "payslipName"
    FROM decisions d JOIN payroll_periods p ON p.id = d.result_id
    WHERE p.status = 'finalized' AND p.corrects_period_id IS NULL AND p.employer_id IS NOT NULL
      AND d.action = 'participation' AND d.command->>'category' = 'later' AND (d.command->>'excluded')::boolean
      AND NOT EXISTS (SELECT 1 FROM payroll_entries e JOIN payroll_periods paid ON paid.id = e.period_id
        WHERE e.employee_id = (d.command->>'employeeId')::uuid AND paid.corrects_period_id IS NULL
          AND paid.status = 'finalized' AND paid.start_on = p.start_on AND paid.end_on = p.end_on
          AND paid.book_id = p.book_id AND paid.employer_id = p.employer_id AND paid.currency = p.currency)
    ORDER BY p.end_on, d.command->>'employeeNumber', p.id`
}

export async function validateRunDates(tx: Tx, bookId: string, command: Extract<PayrollCommand, { action: 'period' }>) {
  const matching = await tx.payrollPeriod.findMany({ where: { bookId, employerId: command.employerId,
    currency: command.currency, startOn: new Date(command.startOn), endOn: new Date(command.endOn),
    correctsPeriodId: null },
    select: { id: true, status: true } })
  if (!command.deferredFrom) {
    if (matching.length) return conflict()
    return
  }
  const { periodId, employeeId } = command.deferredFrom
  if (!matching.some(p => p.id === periodId && p.status === 'finalized')
    || !(await deferredPayroll(tx, bookId, periodId)).some(p => p.employeeId === employeeId)) return conflict()
  if (matching.some(p => p.status !== 'finalized')) return conflict()
}

export function overlappingOrdinaryRuns(period: PayrollPeriod) {
  return { bookId: period.bookId, employerId: period.employerId, id: { not: period.id }, correctsPeriodId: null,
    startOn: { lte: period.endOn }, endOn: { gte: period.startOn } }
}

export async function overlappingPay(tx: Tx, period: PayrollPeriod, employeeIds: string[]) {
  if (!employeeIds.length) return []
  const entries = await tx.payrollEntry.findMany({ where: { employeeId: { in: employeeIds },
    period: overlappingOrdinaryRuns(period) }, orderBy: [{ period: { startOn: 'asc' } }, { periodId: 'asc' }],
    select: { employeeId: true, period: { select: { id: true, startOn: true, endOn: true } } } })
  return entries.map(({ employeeId, period: other }) => ({ employeeId, periodId: other.id,
    startOn: other.startOn.toISOString().slice(0, 10), endOn: other.endOn.toISOString().slice(0, 10) }))
}
