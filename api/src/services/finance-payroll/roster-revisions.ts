import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { digest } from './records.js'

// The caller holds the payroll book lock for contract entry, people imports/undo and department reassignment.
export async function reviseDraftRoster(tx: Prisma.TransactionClient, actorId: string,
  term: { bookId: string; employeeId: string; effectiveOn: Date; currency: string }, employerId: string | null) {
  const { bookId, employeeId, effectiveOn, currency } = term
  const previous = await tx.payrollTerm.findFirst({ where: { bookId, employeeId, effectiveOn: { lt: effectiveOn } },
    orderBy: { effectiveOn: 'desc' }, select: { currency: true } })
  const next = await tx.payrollTerm.findFirst({ where: { bookId, employeeId, effectiveOn: { gt: effectiveOn } },
    orderBy: { effectiveOn: 'asc' }, select: { effectiveOn: true } })
  const changed = await tx.payrollPeriod.updateManyAndReturn({ where: { bookId, employerId, status: 'draft',
    correctsPeriodId: null, endOn: { gte: effectiveOn, ...(next && { lt: next.effectiveOn }) },
    currency: { in: previous ? [currency, previous.currency] : [currency] } },
    data: { version: { increment: 1 } }, select: { id: true, version: true } })
  if (changed.length) await tx.payrollMutation.createMany({ data: changed.map(run => {
    const command = { periodId: run.id, employeeId, version: run.version }
    return { bookId, actorId, key: randomUUID(), resultId: run.id, action: 'roster_change', inputHash: digest(command), command }
  }) })
}
