import type { PayrollPeriod, Prisma } from '@prisma/client'
import { staleTermEmployees } from './review.js'
import { canSignRun, runParticipation } from './participation.js'

/** Return only period IDs for the viewer's work list. The home response contains no pay or approval evidence. */
export async function approvalAttention(tx: Prisma.TransactionClient, periods: PayrollPeriod[], actorId: string,
  limit: string[] | null, mayApprove: boolean) {
  const drafts = mayApprove ? periods.filter(p => p.status === 'draft') : []
  const eligible = new Set<string>()
  if (!drafts.length) return eligible
  const rows = await tx.payrollPeriod.findMany({
    where: { id: { in: drafts.map(p => p.id) }, bookId: drafts[0]!.bookId },
    select: { id: true, approvals: { select: { version: true, groupKey: true } },
      entries: { select: { employeeId: true, termId: true, term: { select: { departmentId: true } } } } } })
  const views = new Map(rows.map(row => [row.id, row]))
  const visible = (p: { departmentId: string | null }) => limit === null ||
    (p.departmentId !== null && limit.includes(p.departmentId))
  for (const period of drafts) {
    const view = views.get(period.id)
    if (!view) continue
    const participation = await runParticipation(tx, period, view.entries.map(e => e.employeeId))
    const departments = [...view.entries.map(e => e.term), ...participation.excludedPeople].filter(visible)
    const stale = await staleTermEmployees(tx, period, view.entries.filter(e => visible(e.term)))
    const decision = await canSignRun(tx, period, actorId, { limit, departmentIds: departments.map(p => p.departmentId),
      signed: view.approvals.filter(a => a.version === period.version).map(a => a.groupKey),
      entryCount: view.entries.length + participation.excludedPeople.length, staleTerms: stale.length,
      outstanding: participation.outstandingPeople.filter(visible).length, permitted: mayApprove })
    if (decision.canApprove) eligible.add(period.id)
  }
  return eligible
}
