import type { PrismaClient } from '@prisma/client'
import {
  attributionFromActorContext,
  type LedgerAttribution,
} from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  UoaSessionIdentity,
} from '@nessie/schemas'
import { UoaBillingError } from './errors.js'

export type BillingTeamPrisma = Pick<
  PrismaClient,
  'user' | 'team'
>

export type BillingTeam = {
  attribution: LedgerAttribution
  sessionIdentity: UoaSessionIdentity & { tokenVersion: number }
  internalOrganizationId: string
  internalTeamId: string
  externalOrgId: string
  externalTeamId: string
}

export class BillingTeamError extends Error {
  constructor(
    public readonly code:
      | 'BILLING_CONTEXT_MISMATCH'
      | 'BILLING_SSO_REQUIRED',
    message: string,
  ) {
    super(message)
    this.name = 'BillingTeamError'
  }
}

export const billingTeamRefusal = (error: BillingTeamError): never => {
  throw new UoaBillingError(error.code === 'BILLING_CONTEXT_MISMATCH'
    ? 'UOA_BILLING_CONTEXT_MISMATCH' : 'UOA_BILLING_SSO_REQUIRED', error.message,
  error.code === 'BILLING_CONTEXT_MISMATCH' ? 409 : 403)
}

export const resolveBillingTeam = async (
  prisma: BillingTeamPrisma,
  actorContext: AuthorizedActionContext,
): Promise<BillingTeam> => {
  const attribution = attributionFromActorContext(actorContext, {
    systemComponent: 'billing-dashboard',
  })
  const sessionIdentity = actorContext.actionContext.uoaIdentity
  const internalTeamId =
    actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  if (
    !internalTeamId
    || actorContext.actor.actorType !== 'user'
    || !sessionIdentity
    || sessionIdentity.tokenVersion === null
  ) {
    throw new BillingTeamError(
      'BILLING_SSO_REQUIRED',
      'Sign in with UnlikeOtherAI SSO and select a team before viewing billing.',
    )
  }

  await assertBillingSubjectReferences(prisma, { organizationId: actorContext.tenant.organizationId,
    teamId: internalTeamId, userId: actorContext.actor.actorId, identity: sessionIdentity })

  return {
    attribution,
    sessionIdentity: {
      ...sessionIdentity,
      tokenVersion: sessionIdentity.tokenVersion,
    },
    internalOrganizationId: actorContext.tenant.organizationId,
    internalTeamId,
    externalOrgId: sessionIdentity.organizationId,
    externalTeamId: sessionIdentity.teamId,
  }
}

/** Match stable product references to the original UOA payer; UOA rechecks live membership at admission. */
export const assertBillingSubjectReferences = async (prisma: BillingTeamPrisma, input: {
  organizationId: string; teamId: string; userId: string; identity: UoaSessionIdentity;
}): Promise<void> => {
  const [person, team] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { uoaSub: true } }),
    prisma.team.findFirst({
      where: {
        id: input.teamId,
        project: { organizationId: input.organizationId },
      },
      select: {
        externalOrgId: true,
        externalTeamId: true,
      },
    }),
  ])
  if (
    !person?.uoaSub
    || !team?.externalOrgId
    || !team.externalTeamId
  ) {
    throw new BillingTeamError(
      'BILLING_SSO_REQUIRED',
      'Sign in with UnlikeOtherAI SSO and select an active organization and team to view billing.',
    )
  }
  if (
    person.uoaSub !== input.identity.subject
    || input.identity.organizationId !== team.externalOrgId
    || input.identity.teamId !== team.externalTeamId
  ) {
    throw new BillingTeamError(
      'BILLING_CONTEXT_MISMATCH',
      'Your signed SSO team does not match the active Nessie team. Sign in again for this team.',
    )
  }

}
