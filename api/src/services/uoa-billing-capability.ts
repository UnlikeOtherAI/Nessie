import type { PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  UoaBillingCapability,
} from '@nessie/schemas'
import type { BillingOrganisationCapabilitiesV1 } from '@unlikeotherai/billing-statement-protocol'

import {
  getUoaBillingOrganisationCapabilities,
} from './uoa-billing-organisation.js'
import type { UoaBillingClientDeps } from './uoa-billing-client.js'

type BillingCapabilityPrisma = Pick<
  PrismaClient,
  'user' | 'team' | 'organization'
>

export const capabilityFromUoaOrganisation = (
  projection: BillingOrganisationCapabilitiesV1,
  tokenVersion: number,
): UoaBillingCapability => {
  const canManageBilling = projection.capabilities.can_manage_billing
  return {
    canManageBilling,
    canReadStatement: projection.capabilities.can_view_billing,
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
  const projection = await getUoaBillingOrganisationCapabilities(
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
