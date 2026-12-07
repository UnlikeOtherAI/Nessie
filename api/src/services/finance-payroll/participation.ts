import type { Prisma, PayrollPeriod } from '@prisma/client'
import { PayrollParticipationEventSchema, type PayrollCommand } from '@nessie/schemas/finance-payroll-records'
import { approvalCoverage } from '../payroll-setup/approvals.js'
import { latestDays } from '../payroll-time/days.js'
import { checkPayConflicts } from './deferred.js'
import { wasPreparedBy } from './access.js'
import { conflict, missing, PayrollError } from './records.js'

type Tx = Prisma.TransactionClient

const rosterRevision = PayrollParticipationEventSchema.pick({ employeeId: true, version: true })

async function participationDecisions(tx: Tx, period: PayrollPeriod, employeeId?: string) {
  const events = await tx.payrollMutation.findMany({ where: { bookId: period.bookId, resultId: period.id,
    action: { in: ['participation', 'roster_change'] },
    ...(employeeId && { command: { path: ['employeeId'], equals: employeeId } }) }, select: { command: true, action: true } })
  const ordered = events.map(event => ({ ...event, ...rosterRevision.parse(event.command) }))
    .sort((a, b) => a.version - b.version)
  const history = ordered.filter(e => e.action === 'participation').map(e => PayrollParticipationEventSchema.parse(e.command))
  const active = new Map(history.map(e => [e.employeeId, e]))
  for (const event of ordered) {
    const decision = active.get(event.employeeId)
    if (decision && (!decision.excluded || (event.action === 'roster_change' && event.version > decision.version))) {
      active.delete(event.employeeId)
    }
  }
  return { history, active }
}

export async function runParticipation(tx: Tx, period: PayrollPeriod, enteredEmployeeIds: string[]) {
  const { history: participationHistory, active } = await participationDecisions(tx, period)
  if (period.status !== 'draft' || period.correctsPeriodId) {
    return { participationHistory, outstandingPeople: [], excludedPeople: [...active.values()] }
  }
  const paidElsewhere = await tx.payrollEntry.findMany({ where: { period: {
    bookId: period.bookId, employerId: period.employerId, currency: period.currency, correctsPeriodId: null,
    status: 'finalized', startOn: period.startOn, endOn: period.endOn } },
    select: { employeeId: true } })
  const omit = [...enteredEmployeeIds, ...paidElsewhere.map(e => e.employeeId)]
  const people = await tx.payrollEmployee.findMany({
    where: { bookId: period.bookId, employerId: period.employerId, id: { notIn: omit } },
    select: { id: true, employeeNumber: true, payslipName: true,
      terms: { where: { supersededAt: null, effectiveOn: { lte: period.endOn } },
      orderBy: { effectiveOn: 'desc' }, take: 1, select: { id: true, currency: true, departmentId: true } } },
    orderBy: [{ employeeNumber: 'asc' }, { id: 'asc' }],
  })
  // Select the effective term before comparing currency: an earlier superseded contract must never qualify.
  const eligible = people.flatMap(p => {
    const term = p.terms[0]
    return term?.currency === period.currency ? [{ employeeId: p.id, employeeNumber: p.employeeNumber,
      payslipName: p.payslipName, termId: term.id, departmentId: term.departmentId }] : []
  })
  const excluded = (p: typeof eligible[number]) => {
    const decision = active.get(p.employeeId)
    return decision?.excluded === true && decision.termId === p.termId
  }
  const excludedPeople = eligible.filter(excluded).map(person => ({
    ...person, reviewedPay: active.get(person.employeeId)?.reviewedPay,
  }))
  return { outstandingPeople: eligible.filter(p => !excluded(p)), excludedPeople, participationHistory }
}

export async function updateParticipation(tx: Tx, bookId: string,
  command: Extract<PayrollCommand, { action: 'participation' }>) {
  const period = await tx.payrollPeriod.findFirst({ where: { bookId, id: command.periodId },
    include: { entries: { select: { employeeId: true } } } })
  if (!period) return missing()
  if (period.version !== command.version || period.status !== 'draft' || period.correctsPeriodId) return conflict()
  if (command.excluded !== Boolean(command.category)) return conflict()
  if (command.reviewedPay) {
    if (!command.excluded || command.category !== 'notOwed') return conflict()
    await checkPayConflicts(tx, period, command.employeeId, command.reviewedPay)
  }
  const otherEntries = period.entries.filter(e => e.employeeId !== command.employeeId)
  const coverage = await runParticipation(tx, period, otherEntries.map(e => e.employeeId))
  const candidate = (command.excluded ? coverage.outstandingPeople : coverage.excludedPeople)
    .find(p => p.employeeId === command.employeeId && p.termId === command.termId)
  if (!candidate) return conflict()
  const dayScope = { bookId, periodId: period.id, employeeId: command.employeeId }
  if (command.excluded && (await latestDays(tx, dayScope)).length) {
    throw new PayrollError('exclusion_has_time')
  }
  const removed = command.excluded ? await tx.payrollEntry.findFirst({ where: { bookId, periodId: period.id,
    employeeId: command.employeeId }, select: { id: true, gross: true, net: true } }) : null
  if (removed) await tx.payrollEntry.delete({ where: { id: removed.id } })
  const version = period.version + 1
  await tx.payrollPeriod.update({ where: { id: period.id }, data: { version } })
  return { id: period.id, audit: { ...command, employeeNumber: candidate.employeeNumber,
    payslipName: candidate.payslipName, departmentId: candidate.departmentId, version,
    ...(removed && { removedEntryId: removed.id, removedGross: removed.gross.toFixed(),
      removedNet: removed.net.toFixed() }) } }
}

export async function canSignRun(tx: Tx, period: PayrollPeriod, actorId: string,
  input: { limit: string[] | null; departmentIds: (string | null)[]; signed: string[];
    staleTerms?: number; outstanding: number; entryCount: number; permitted: boolean }) {
  const ready = period.status === 'draft' && input.entryCount > 0
    && !input.outstanding && !input.staleTerms
    && approvalCoverage(input.departmentIds, input.limit, input.signed).eligible.length > 0
  const needsOtherApprover = ready && period.secondApprover
    && await wasPreparedBy(tx, period.bookId, period.id, actorId)
  return { canApprove: ready && input.permitted && !needsOtherApprover, needsOtherApprover }
}

export async function requireIncluded(tx: Tx, period: PayrollPeriod, employeeId: string, termId: string) {
  const { active } = await participationDecisions(tx, period, employeeId)
  if (active.get(employeeId)?.termId === termId) return conflict()
}
