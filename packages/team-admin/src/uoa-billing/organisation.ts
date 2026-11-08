import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { clientForSubject, type UoaBillingClientDeps, type UoaOrganisationBillingClient,
  type UoaOrganisationBillingSubject } from './client.js'
import { resolveBillingTeam, BillingTeamError, billingTeamRefusal, type BillingTeamPrisma } from './team.js'
import { loadBillingSettings } from './settings.js'
import { UoaBillingError } from './errors.js'

export type OrganisationBillingPrisma = BillingTeamPrisma & Pick<PrismaClient, 'organization'>

/** Admission decides which context exists. UOA alone decides financial authority. */
export const createUoaOrganisationBillingClient = async (
  prisma: OrganisationBillingPrisma, actor: AuthorizedActionContext, deps: UoaBillingClientDeps = {},
): Promise<UoaOrganisationBillingClient> => {
  const settings = loadBillingSettings(deps.env ?? process.env, 'customer_lifecycle')
  const identity = actor.actionContext.uoaIdentity
  if (actor.actor.actorType !== 'user' || !identity || identity.tokenVersion === null
    || identity.tokenVersion === undefined) {
    throw new UoaBillingError('UOA_BILLING_SSO_REQUIRED', 'Sign in with UnlikeOtherAI to view billing.', 409)
  }
  let subject: UoaOrganisationBillingSubject
  if (actor.tenant.teamId) {
    const team = await resolveBillingTeam(prisma, actor).catch((error: unknown) => {
      if (error instanceof BillingTeamError) return billingTeamRefusal(error)
      throw error
    })
    subject = { organizationId: team.externalOrgId, teamId: team.externalTeamId,
      assuranceTeamId: identity.teamId, userId: identity.subject, tokenVersion: identity.tokenVersion,
      assuranceCredentialId: identity.assuranceCredentialId, financialScope: 'organisation' }
  } else {
    const [person, organization] = await Promise.all([
      prisma.user.findUnique({ where: { id: actor.actor.actorId }, select: { uoaSub: true } }),
      prisma.organization.findUnique({ where: { id: actor.tenant.organizationId }, select: { externalOrgId: true } }),
    ])
    if (!person?.uoaSub || person.uoaSub !== identity.subject
      || organization?.externalOrgId !== identity.organizationId) {
      throw new UoaBillingError('UOA_BILLING_CONTEXT_MISMATCH', 'This session does not match the billing organisation.', 409)
    }
    subject = { organizationId: identity.organizationId, teamId: null,
      assuranceTeamId: identity.teamId, userId: identity.subject, tokenVersion: identity.tokenVersion,
      assuranceCredentialId: identity.assuranceCredentialId, financialScope: 'organisation' }
  }
  return clientForSubject(settings, subject, deps)
}
