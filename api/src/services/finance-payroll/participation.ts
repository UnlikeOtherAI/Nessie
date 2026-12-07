import type { Prisma, PayrollPeriod } from '@prisma/client'
import { PayrollParticipationEventSchema, type PayrollCommand } from '@nessie/schemas/finance-payroll-records'
import { approvalCoverage } from '../payroll-setup/approvals.js'
import { wasPreparedBy } from './access.js'
import { conflict, missing } from './records.js'

type Tx = Prisma.TransactionClient

export async function runParticipation(tx: Tx, period: PayrollPeriod, enteredEmployeeIds: string[]) {
  const events = await tx.payrollMutation.findMany({ where: { bookId: period.bookId, resultId: period.id,
    action: 'participation' }, select: { command: true } })
  const participationHistory = events.map(e => PayrollParticipationEventSchema.parse(e.command))
    .sort((a, b) => a.version - b.version)
  const decisions = new Map(participationHistory.map(event => [event.employeeId, event]))
  // Finalized and approved periods retain the recorded history. Later hires and contract changes cannot rewrite it.
  const people = period.status !== 'draft' || period.correctsPeriodId ? [] : await tx.payrollEmployee.findMany({
    where: { bookId: period.bookId, employerId: period.employerId, id: { notIn: enteredEmployeeIds } },
    select: { id: true, employeeNumber: true, terms: { where: { effectiveOn: { lte: period.endOn } },
      orderBy: { effectiveOn: 'desc' }, take: 1, select: { id: true, currency: true, departmentId: true } } },
    orderBy: [{ employeeNumber: 'asc' }, { id: 'asc' }],
  })
  // Select the effective term before comparing currency: an earlier superseded contract must never qualify.
  const eligible = people.flatMap(p => {
    const term = p.terms[0]
    return term?.currency === period.currency ? [{ employeeId: p.id, employeeNumber: p.employeeNumber,
      termId: term.id, departmentId: term.departmentId }] : []
  })
  const excluded = (p: typeof eligible[number]) => {
    const decision = decisions.get(p.employeeId)
    return decision?.excluded === true && decision.termId === p.termId
  }
  return { outstandingPeople: eligible.filter(p => !excluded(p)), excludedPeople: eligible.filter(excluded),
    participationHistory }
}

export async function updateParticipation(tx: Tx, bookId: string,
  command: Extract<PayrollCommand, { action: 'participation' }>) {
  const period = await tx.payrollPeriod.findFirst({ where: { bookId, id: command.periodId },
    include: { entries: { select: { employeeId: true } } } })
  if (!period) return missing()
  if (period.version !== command.version || period.status !== 'draft' || period.correctsPeriodId) return conflict()
  const coverage = await runParticipation(tx, period, period.entries.map(e => e.employeeId))
  const candidate = (command.excluded ? coverage.outstandingPeople : coverage.excludedPeople)
    .find(p => p.employeeId === command.employeeId && p.termId === command.termId)
  if (!candidate) return conflict()
  const version = period.version + 1
  await tx.payrollPeriod.update({ where: { id: period.id }, data: { version } })
  return { id: period.id, audit: { ...command, ...candidate, version } }
}

export async function canSignRun(tx: Tx, period: PayrollPeriod, actorId: string,
  input: { limit: string[] | null; departmentIds: (string | null)[]; signed: string[];
    outstanding: number; entryCount: number; permitted: boolean }) {
  const ready = period.status === 'draft' && input.permitted && input.entryCount > 0 && !input.outstanding
    && approvalCoverage(input.departmentIds, input.limit, input.signed).eligible.length > 0
  const needsOtherApprover = ready && period.secondApprover && await wasPreparedBy(tx, period.bookId, period.id, actorId)
  return { canApprove: ready && !needsOtherApprover, needsOtherApprover }
}

export async function requireIncluded(tx: Tx, period: PayrollPeriod, employeeId: string, termId: string) {
  const events = await tx.payrollMutation.findMany({ where: { bookId: period.bookId, resultId: period.id,
    action: 'participation', command: { path: ['employeeId'], equals: employeeId } }, select: { command: true } })
  const latest = events.map(e => PayrollParticipationEventSchema.parse(e.command)).sort((a,b) => b.version - a.version)[0]
  if (latest?.excluded && latest.termId === termId) return conflict()
}
