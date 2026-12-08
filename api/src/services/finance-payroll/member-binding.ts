import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { listTeamMembers, resolveUoaRosterTeam, withUoaRosterSubjectAssertion, type UoaRosterDeps } from '@nessie/team-admin'
import { missing, PayrollError } from './records.js'

export async function requirePayrollTeamSubjects(db: PrismaClient, actor: AuthorizedActionContext,
  subjects: readonly string[], assuranceResolver?: UoaAssuranceResolver, transport?: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'>) {
  const requested = [...new Set(subjects)]
  if (!requested.length) return
  const identity = actor.actionContext.uoaIdentity
  const team = await resolveUoaRosterTeam(db, { organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId! })
  if (!team || !identity || identity.organizationId !== team.externalOrgId
    || identity.teamId !== team.externalTeamId) return missing()
  const proof = await withUoaRosterSubjectAssertion(team, identity, { ...transport, assuranceResolver })
  for (let index = 0; index < requested.length; index += 100) {
    const selected = requested.slice(index, index + 100)
    const page = await listTeamMembers(team, { status: 'ACTIVE', limit: selected.length, subjectIds: selected }, proof)
    const members = new Set(page.items.filter(member => member.status === 'ACTIVE' && member.orgRole !== null).map(member => member.uoaSub))
    if (page.meta.hasMore || !selected.every(subject => members.has(subject))) return missing()
  }
}

/** All person and import commands call this under the team's payroll book write lock. */
export async function requireUnusedPayrollSubject(tx: Prisma.TransactionClient, bookId: string,
  employerId: string | null,
  uoaSubject: string | null | undefined, employeeId?: string) {
  if (uoaSubject && await tx.payrollEmployee.findFirst({ where: { bookId, employerId, uoaSubject,
    ...(employeeId && { id: { not: employeeId } }) }, select: { id: true } })) throw new PayrollError('member_linked')
}
