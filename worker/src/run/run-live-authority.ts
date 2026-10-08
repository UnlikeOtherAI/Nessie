import type { PrismaClient } from '@prisma/client'
import {
  resolveLiveEntitlementDecision,
  type LiveEntitlements,
  type ResolveLiveEntitlementsDeps,
  type ResolveLiveEntitlementsInput,
} from '@nessie/runtime'

import { FatalToolExecutionError } from './tool-execution-errors.js'

/** A fresh upstream decision was unavailable; it conveyed no revocation. */
export class RunAuthorityUnavailableError extends FatalToolExecutionError {
  constructor() {
    super('Current identity authority could not be checked')
  }
}

/** The one worker-run boundary for a human's current org/team authority. */
export const resolveRunLiveEntitlements = async (
  prisma: PrismaClient,
  input: ResolveLiveEntitlementsInput,
  deps?: ResolveLiveEntitlementsDeps,
): Promise<LiveEntitlements> => {
  const decision = await resolveLiveEntitlementDecision(prisma, input, deps)
  if (decision.status === 'unavailable') throw new RunAuthorityUnavailableError()
  return decision.status === 'allowed' ? decision.entitlements : { kind: 'denied' }
}
