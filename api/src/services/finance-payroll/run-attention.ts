import type { PayrollPeriod, Prisma } from '@prisma/client'
import { approvalCoverage } from '../payroll-setup/approvals.js'
import { wasPreparedBy } from './access.js'

type Period = Pick<PayrollPeriod, 'id' | 'bookId' | 'status' | 'version' | 'secondApprover'>

export async function draftApproval(tx: Prisma.TransactionClient, period: Period, actorId: string,
  departments: (string | null)[], limit: string[] | null, signed: { version: number; groupKey: string }[],
  mayApprove: boolean) {
  const pending = period.status === 'draft' && approvalCoverage(departments, limit,
    signed.filter(a => a.version === period.version).map(a => a.groupKey)).eligible.length > 0
  const needsOtherApprover = pending && period.secondApprover && await wasPreparedBy(tx, period.bookId, period.id, actorId)
  return { needsOtherApprover, canApprove: pending && mayApprove && !needsOtherApprover }
}

/** A home row carries only the action available to this viewer, never pay, names or other departments. */
export async function approvalAttention(tx: Prisma.TransactionClient, periods: Period[], actorId: string,
  limit: string[] | null, mayApprove: boolean) {
  const drafts = mayApprove ? periods.filter(p => p.status === 'draft') : []
  const eligible = new Set<string>()
  if (!drafts.length) return eligible
  const rows = await tx.payrollPeriod.findMany({ where: { id: { in: drafts.map(p => p.id) }, bookId: drafts[0]!.bookId },
    select: { id: true, approvals: { select: { version: true, groupKey: true } },
      entries: { where: limit === null ? {} : { term: { departmentId: { in: limit } } },
        select: { term: { select: { departmentId: true } } } } } })
  const views = new Map(rows.map(row => [row.id, row]))
  for (const period of drafts) {
    const view = views.get(period.id)
    if (view && (await draftApproval(tx, period, actorId, view.entries.map(e => e.term.departmentId),
      limit, view.approvals, true)).canApprove) eligible.add(period.id)
  }
  return eligible
}
