import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { listTeamMembers, resolveUoaRosterTeam, withUoaRosterSubjectAssertion } from '@nessie/team-admin'
import { missing } from './records.js'

export async function requirePayrollTeamSubjects(db: PrismaClient, actor: AuthorizedActionContext,
  subjects: readonly string[], assuranceResolver?: UoaAssuranceResolver) {
  const requested = [...new Set(subjects)]
  if (!requested.length) return
  const identity = actor.actionContext.uoaIdentity
  const team = await resolveUoaRosterTeam(db, { organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId! })
  if (!team || !identity || identity.organizationId !== team.externalOrgId || identity.teamId !== team.externalTeamId) return missing()
  const proof = await withUoaRosterSubjectAssertion(team, identity, { assuranceResolver })
  for (let index = 0; index < requested.length; index += 100) {
    const selected = requested.slice(index, index + 100)
    const page = await listTeamMembers(team, { status: 'ACTIVE', limit: selected.length, subjectIds: selected }, proof)
    const members = new Set(page.items.filter(member => member.status === 'ACTIVE' && member.orgRole !== null).map(member => member.uoaSub))
    if (page.meta.hasMore || !selected.every(subject => members.has(subject))) return missing()
  }
}
