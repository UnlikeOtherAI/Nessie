import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { getUoaBillingCapability } from './uoa-billing-capability.js'
import { UoaBillingError, type UoaBillingClientDeps } from './uoa-billing-client.js'

/** A selected cap is a human instruction bound to their current UOA subject. */
export async function assertRunCreditBudgetAuthorizer(
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  deps: UoaBillingClientDeps = {},
): Promise<void> {
  if (actor.actor.actorType !== 'user') {
    throw new UoaBillingError('UOA_BILLING_FORBIDDEN',
      'A current linked UOA user is required for a run credit cap.', 403)
  }
  const capability = await getUoaBillingCapability(prisma, actor, deps)
  if (capability.scope.userId !== actor.actionContext.uoaIdentity?.subject) {
    throw new UoaBillingError('UOA_BILLING_FORBIDDEN',
      'A current linked UOA user is required for a run credit cap.', 403)
  }
}
