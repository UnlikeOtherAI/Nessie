import { Prisma, type PayrollPeriod } from '@prisma/client'
import { PayrollCommandSchema, type PayrollCommand, type PayrollOverlapReview } from '@nessie/schemas/finance-payroll-records'
import { conflict } from './records.js'

type Tx = Prisma.TransactionClient
type Deferred = { periodId: string; employeeId: string; employeeNumber: string; payslipName: string | null;
  employerId: string; currency: string; startOn: string; endOn: string }

export async function deferredPayroll(tx: Tx, bookId: string, periodId?: string, employees?: string[]) {
  return tx.$queryRaw<Deferred[]>`
    WITH decisions AS (
      SELECT DISTINCT ON (m.result_id, m.command->>'employeeId') m.result_id, m.command, m.action
      FROM payroll_mutations m WHERE m.book_id = ${bookId}::uuid AND m.action IN ('participation','roster_change')
        ${employees ? Prisma.sql`AND m.command->>'employeeId' = ANY(${employees}::text[])` : Prisma.empty}
      ORDER BY m.result_id, m.command->>'employeeId', (m.command->>'version')::int DESC
    )
    SELECT p.id AS "periodId", p.employer_id AS "employerId", p.currency,
      p.start_on::text AS "startOn", p.end_on::text AS "endOn", d.command->>'employeeId' AS "employeeId",
      d.command->>'employeeNumber' AS "employeeNumber", d.command->>'payslipName' AS "payslipName"
    FROM decisions d JOIN payroll_periods p ON p.id = d.result_id
    WHERE p.status = 'finalized' AND p.corrects_period_id IS NULL AND p.employer_id IS NOT NULL
      ${periodId ? Prisma.sql`AND p.id = ${periodId}::uuid` : Prisma.empty}
      AND d.action = 'participation' AND d.command->>'category' = 'later' AND (d.command->>'excluded')::boolean
      AND NOT EXISTS (SELECT 1 FROM payroll_entries e JOIN payroll_periods paid ON paid.id = e.period_id
        WHERE e.employee_id = (d.command->>'employeeId')::uuid AND paid.corrects_period_id IS NULL
          AND paid.status = 'finalized' AND paid.start_on = p.start_on AND paid.end_on = p.end_on
          AND paid.book_id = p.book_id AND paid.employer_id = p.employer_id AND paid.currency = p.currency)
      AND NOT EXISTS (SELECT 1 FROM decisions settled JOIN payroll_periods done ON done.id = settled.result_id
        WHERE settled.command->>'employeeId' = d.command->>'employeeId' AND done.status = 'finalized'
          AND settled.action = 'participation' AND settled.command->>'category' = 'notOwed'
          AND (settled.command->>'excluded')::boolean AND settled.command#>>'{reviewedPay,periodId}' = p.id::text
          AND done.corrects_period_id IS NULL AND done.book_id = p.book_id AND done.employer_id = p.employer_id
          AND done.currency = p.currency AND done.start_on = p.start_on AND done.end_on = p.end_on)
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

function overlappingOrdinaryRuns(period: PayrollPeriod) {
  return { bookId: period.bookId, employerId: period.employerId, id: { not: period.id }, correctsPeriodId: null,
    startOn: { lte: period.endOn }, endOn: { gte: period.startOn } }
}

type Overlap = { employeeId: string; periodId: string; startOn: string; endOn: string;
  reserved?: true; entryId?: string; adjustment?: true }
const day = (value: Date) => value.toISOString().slice(0, 10)

async function reviewOrigins(tx: Tx, period: PayrollPeriod, sameDates: Deferred[]) {
  const exact = new Map(sameDates.map(p => [p.employeeId, p.periodId]))
  if (sameDates.length !== exact.size) {
    const creation = await tx.payrollMutation.findFirst({ where: { bookId: period.bookId, resultId: period.id,
      action: 'period' }, select: { command: true } })
    const source = PayrollCommandSchema.safeParse(creation?.command)
    const chosen = source.success && source.data.action === 'period' ? source.data.deferredFrom : undefined
    if (chosen && sameDates.some(p => p.periodId === chosen.periodId && p.employeeId === chosen.employeeId)) {
      exact.set(chosen.employeeId, chosen.periodId)
    }
  }
  return exact
}

export async function payConflicts(tx: Tx, period: PayrollPeriod, employeeIds: string[]) {
  const overlappingPay: Overlap[] = []
  const overlapReviews: (PayrollOverlapReview & { employeeId: string })[] = []
  if (!employeeIds.length || period.correctsPeriodId) return { overlappingPay, overlapReviews }
  const entries = await tx.payrollEntry.findMany({ where: { employeeId: { in: employeeIds },
    period: overlappingOrdinaryRuns(period) }, orderBy: [{ period: { startOn: 'asc' } }, { periodId: 'asc' }],
    select: { id: true, employeeId: true, slipDigest: true,
      period: { select: { id: true, startOn: true, endOn: true, status: true } } } })
  const start = day(period.startOn), end = day(period.endOn)
  const debts = (await deferredPayroll(tx, period.bookId, undefined, employeeIds)).filter(p =>
    p.employerId === period.employerId && p.startOn <= end && p.endOn >= start)
  const sameDates = debts.filter(p => p.currency === period.currency && p.startOn === start && p.endOn === end)
  const exact = await reviewOrigins(tx, period, sameDates)
  for (const { id, employeeId, period: other, slipDigest } of entries) {
    const issued = other.status === 'finalized' && slipDigest
    overlappingPay.push({ employeeId, periodId: other.id, startOn: day(other.startOn), endOn: day(other.endOn),
      ...(issued && { entryId: id }) })
  }
  // Original dates take priority if two historical deferrals themselves overlap.
  const reserved = debts.filter(p => !exact.has(p.employeeId))
  const existing = reserved.length ? await tx.payrollEntry.findMany({
    where: { periodId: period.id, employeeId: { in: reserved.map(p => p.employeeId) } }, select: { employeeId: true },
  }) : []
  const alreadyEntered = new Set(existing.map(e => e.employeeId))
  for (const p of reserved) {
    if (!alreadyEntered.has(p.employeeId)) overlappingPay.push({ employeeId: p.employeeId, periodId: p.periodId,
      startOn: p.startOn, endOn: p.endOn, reserved: true })
  }
  const overlappingEntries = new Map<string, Overlap[]>()
  for (const row of overlappingPay) {
    const prior = overlappingEntries.get(row.employeeId)
    if (prior) prior.push(row)
    else overlappingEntries.set(row.employeeId, [row])
  }
  for (const [employeeId, periodId] of exact) {
    const others = overlappingEntries.get(employeeId) ?? []
    if (others.length && others.every(p => p.entryId && (p.startOn !== start || p.endOn !== end))) {
      overlapReviews.push({ employeeId, periodId, entryIds: others.map(p => p.entryId!) })
    }
  }
  if (overlapReviews.length) {
    const reviews = new Map(overlapReviews.map(r => [r.employeeId, r]))
    const adjustments = await tx.payrollEntry.findMany({
      where: { bookId: period.bookId, employeeId: { in: [...reviews.keys()] }, slipDigest: { not: null },
        period: { status: 'finalized', correctsPeriodId: { in: entries.map(e => e.period.id) } } },
      select: { id: true, employeeId: true, period: { select: { id: true,
        correctsPeriodId: true, startOn: true, endOn: true } } },
      orderBy: { id: 'asc' },
    })
    for (const { employeeId, id, period: other } of adjustments) {
      if (!overlappingEntries.get(employeeId)?.some(p => p.periodId === other.correctsPeriodId)) continue
      reviews.get(employeeId)!.entryIds.push(id)
      overlappingPay.push({ employeeId, periodId: other.id, startOn: day(other.startOn), endOn: day(other.endOn),
        entryId: id, adjustment: true })
    }
  }
  return { overlappingPay, overlapReviews }
}

export async function checkPayConflicts(tx: Tx, period: PayrollPeriod, employeeId: string,
  reviewed?: PayrollOverlapReview) {
  const { overlappingPay, overlapReviews: [expected] } = await payConflicts(tx, period, [employeeId])
  if (!overlappingPay.length && !reviewed) return
  if (!reviewed || !expected || reviewed.periodId !== expected.periodId) return conflict()
  const submitted = new Set(reviewed.entryIds)
  if (submitted.size !== reviewed.entryIds.length || submitted.size !== expected.entryIds.length
    || !expected.entryIds.every(id => submitted.has(id))) return conflict()
}
