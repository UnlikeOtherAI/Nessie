import type { PrismaClient } from '@prisma/client'
import { digest, missing, PayrollError, payslip, slipInclude } from './records.js'

/** Storage projection for the self-service boundary after it proved the live subject, team and step-up. */
type OwnScope = { organizationId: string; teamId: string; uoaSubject: string }
const ownEntries = ({ organizationId, teamId, uoaSubject }: OwnScope) => {
  if (!organizationId || !teamId || !uoaSubject) return missing()
  return { recipient: { uoaSubject }, period: { status: 'finalized', book: { organizationId, teamId } }, term: { employee: { uoaSubject } } }
}

export async function hasOwnPayrollSlips(db: PrismaClient, scope: OwnScope) {
  return Boolean(await db.payrollEntry.findFirst({ where: ownEntries(scope), select: { id: true } }))
}

export async function listOwnPayrollSlips(db: PrismaClient, scope: OwnScope) {
  const entries = await db.payrollEntry.findMany({ where: ownEntries(scope), orderBy: [{ period: { payOn: 'desc' } },
    { id: 'asc' }],
    select: { id: true, period: { select: { id: true, startOn: true, endOn: true, payOn: true, currency: true,
      correctsPeriodId: true } } } })
  return entries.map(({ id, period }) => ({ id, periodId: period.id, startOn: period.startOn.toISOString().slice(0, 10),
    endOn: period.endOn.toISOString().slice(0, 10), payOn: period.payOn.toISOString().slice(0, 10),
      currency: period.currency,
    adjustment: !!period.correctsPeriodId }))
}
export async function readOwnPayrollSlip(db: PrismaClient, scope: OwnScope, entryId: string) {
  const entry = await db.payrollEntry.findFirst({ where: { id: entryId, ...ownEntries(scope) }, include: { period: true,
    ...slipInclude } })
  if (!entry) return missing()
  const slip = payslip(entry, entry.period)
  if (entry.slipDigest !== digest(slip)) throw new PayrollError('integrity')
  return slip
}
