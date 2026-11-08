import type { PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  UoaBillingCapability,
} from '@nessie/schemas'
import type { BillingCapabilitiesV2 } from '@unlikeotherai/billing-statement-protocol'

import {
  getUoaBillingAuthority,
} from './uoa-billing-authority.js'
import type { UoaBillingClientDeps } from './uoa-billing-client.js'

type BillingCapabilityPrisma = Pick<
  PrismaClient,
  'user' | 'team' | 'organization'
>

export const capabilityFromUoaOrganisation = (
  projection: BillingCapabilitiesV2,
  tokenVersion: number,
): UoaBillingCapability => {
  const canManageBilling = projection.access === 'organisation_manager'
  return {
    canManageBilling,
    canReadStatement: canManageBilling,
    canReadTeamUsage: projection.access === 'team_reader',
    scope: {
      organisationId: projection.subject.organisation_id,
      teamId: projection.subject.team_id,
      tokenVersion,
      userId: projection.subject.user_id,
    },
  }
}

/**
 * UOA's projection is both the authority decision and the exact subject that
 * owns it. Local organisation roles must not be used for either purpose.
 */
export const getUoaBillingCapability = async (
  prisma: BillingCapabilityPrisma,
  actorContext: AuthorizedActionContext,
  deps?: UoaBillingClientDeps,
): Promise<UoaBillingCapability> => {
  const projection = await getUoaBillingAuthority(
    prisma,
    actorContext,
    deps,
  )
  const tokenVersion = actorContext.actionContext.uoaIdentity?.tokenVersion
  if (tokenVersion === null || tokenVersion === undefined) {
    throw new Error('Billing capability resolved without a UOA credential epoch')
  }
  return capabilityFromUoaOrganisation(projection, tokenVersion)
}
