import type { PrismaClient } from '@prisma/client'
import {
  resolveLiveEntitlementDecision, consumeBoundActorHumanAuthority,
  type LiveEntitlements,
  type ResolveLiveEntitlementsDeps,
  type ResolveLiveEntitlementsInput,
} from '@nessie/runtime'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { HumanAuthorityDeferredError } from './human-authority.js'
import { consumePresencePeople, presenceSourceFor } from './execute/shared-presence-authority.js'

import { FatalToolExecutionError } from './tool-execution-errors.js'

/** A fresh upstream decision was unavailable; it conveyed no revocation. */
export class RunAuthorityUnavailableError extends FatalToolExecutionError {
  constructor() {
    super('Current identity authority could not be checked')
  }
}

export const isTemporaryRunAuthorityFailure = (error: unknown): boolean =>
  error instanceof RunAuthorityUnavailableError
  || error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable'

/** The one worker-run boundary for a human's current org/team authority. */
export const resolveRunLiveEntitlements = async (
  prisma: PrismaClient,
  input: ResolveLiveEntitlementsInput & { actorContext?: AuthorizedActionContext },
  deps?: ResolveLiveEntitlementsDeps,
): Promise<LiveEntitlements> => {
  if (input.actorContext) {
    const actor = input.actorContext
    const userId = actor.actionContext.effectiveUserId
      ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : undefined)
    if (actor.tenant.organizationId !== input.organizationId || userId !== input.userId
      || JSON.stringify(actor.actionContext.uoaIdentity) !== JSON.stringify(input.uoaIdentity)) {
      throw new HumanAuthorityDeferredError('denied')
    }
    const source = presenceSourceFor(actor)
    const prepared = source
      ? await consumePresencePeople(prisma, source)
      : await consumeBoundActorHumanAuthority(prisma, actor)
    if (prepared?.status === 'allowed') return prepared.entitlements
    throw new HumanAuthorityDeferredError(
      prepared?.status === 'unavailable' || prepared?.status === 'expired' ? 'unavailable' : 'denied')
  }
  const decision = await resolveLiveEntitlementDecision(prisma, input, deps)
  if (decision.status === 'unavailable') throw new RunAuthorityUnavailableError()
  return decision.status === 'allowed' ? decision.entitlements : { kind: 'denied' }
}
