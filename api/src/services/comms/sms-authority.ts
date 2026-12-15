import type { AuthorizedActionContext } from '@nessie/schemas'
import type { SmsActor } from '@nessie/team-admin'
import { readUoaOrganizationTeam, SmsDomainError, withUoaOrgRosterSubjectAssertion } from '@nessie/team-admin'
import type { CommsSmsRuntime } from '@nessie/team-admin'
import { resolveOrganizationAdministrationAccess } from '../uoa-organization-administration.js'
import type { RouteDeps } from '../../routes/types.js'
import { createUoaBillingClient } from '../uoa-billing-client.js'
import { createUoaSmsBilling } from '../uoa-sms-billing.js'

export type SmsAuthorityDeps = Pick<RouteDeps, 'prisma' | 'uoaAssuranceResolver'>

/** Org admission has exactly the existing UOA authority and unbound-install fallback. */
export const createSmsActor = async (deps: SmsAuthorityDeps, actor: AuthorizedActionContext,
  targetHierarchy?: (organizationId: string, teamId: string) => Promise<boolean>): Promise<SmsActor> => {
  const organization = await deps.prisma.organization.findUniqueOrThrow({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  const readAccess = async () => {
    const membership = !organization.externalOrgId ? await deps.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: actor.tenant.organizationId, userId: actor.actor.actorId } },
      select: { role: true, deactivatedAt: true },
    }) : null
    return (await resolveOrganizationAdministrationAccess({ actorContext: actor, organization,
      localRole: membership?.deactivatedAt === null ? membership.role : null },
      { assuranceResolver: deps.uoaAssuranceResolver })).status
  }
  return { organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
    billing: async () => createUoaSmsBilling(await createUoaBillingClient(deps.prisma, actor,
      { assuranceResolver: deps.uoaAssuranceResolver }),
      actor.tenant.organizationId),
    authorizeAdministration: readAccess,
    authorizeTargetTeam: async (teamId) => {
      if (targetHierarchy) return targetHierarchy(actor.tenant.organizationId, teamId)
      if (organization.externalOrgId) {
        const team = await deps.prisma.team.findUnique({ where: { id: teamId },
          select: { externalOrgId: true, externalTeamId: true } })
        if (!team?.externalTeamId || team.externalOrgId !== organization.externalOrgId) return false
        await readUoaOrganizationTeam({ externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId },
          await withUoaOrgRosterSubjectAssertion(team.externalOrgId, actor.actionContext.uoaIdentity,
            { assuranceResolver: deps.uoaAssuranceResolver }))
        return true
      }
      return await deps.prisma.team.count({ where: { id: teamId,
        project: { organizationId: actor.tenant.organizationId } } }) === 1
    },
  }
}

export const admitSmsAdministration = async (deps: SmsAuthorityDeps, sms: CommsSmsRuntime,
  context: AuthorizedActionContext): Promise<SmsActor> => {
  const actor = await createSmsActor(deps, context)
  if (sms.billingForActor) actor.billing = () => sms.billingForActor!(context)
  const access = await actor.authorizeAdministration()
  if (access !== 'allowed') throw new SmsDomainError('SMS_ADMIN_UNAVAILABLE', access === 'unavailable' ? 503 : 403)
  return actor
}
