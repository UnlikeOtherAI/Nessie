import { actorHumanAssuranceResolver, ensureUoaPrincipalReference } from '@nessie/runtime'
import type { ExecutorSessionSharePeople } from '@nessie/executor-manage'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import type { RouteDeps } from '../routes/types.js'

/** Live roster identity resolution, scoped by the session owner's original team and custody. */
export const executorSessionSharePeople = (
  deps: Pick<RouteDeps, 'prisma' | 'uoaIdentityDirectory' | 'personDisplays'>,
): ExecutorSessionSharePeople => ({
  recipient: async (actor, email) => {
    const organization = await deps.prisma.organization.findUnique({ where: { id: actor.tenant.organizationId },
      select: { externalOrgId: true } })
    if (!organization?.externalOrgId) return null // The package owns the unbound-install reader.
    const team = await deps.prisma.team.findFirst({ where: { id: actor.tenant.teamId ?? '',
      project: { organizationId: actor.tenant.organizationId } },
    select: { externalOrgId: true, externalTeamId: true } })
    const identity = actor.actionContext.uoaIdentity
    if (!team?.externalTeamId || team.externalOrgId !== organization.externalOrgId || !identity
      || identity.organizationId !== organization.externalOrgId || identity.teamId !== team.externalTeamId) {
      throw new UoaRosterIdentityError('The selected team proof is unavailable.')
    }
    const roster = await deps.uoaIdentityDirectory.listCurrent({ externalOrgId: organization.externalOrgId,
      externalTeamId: team.externalTeamId, identity, assuranceResolver: actorHumanAssuranceResolver(actor) })
    const matches = roster.filter(person => person.status === 'ACTIVE' && person.orgRole
      && person.email?.trim().toLowerCase() === email.trim().toLowerCase())
    if (matches.length !== 1) return null
    return (await ensureUoaPrincipalReference(deps.prisma, matches[0]!.uoaSub)).id
  },
  displays: async (actor, userIds) => {
    if (!actor.tenant.teamId) throw new UoaRosterIdentityError('The selected team proof is unavailable.')
    return deps.personDisplays.resolve(deps.prisma, { organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId, userIds, identity: actor.actionContext.uoaIdentity })
  },
})
