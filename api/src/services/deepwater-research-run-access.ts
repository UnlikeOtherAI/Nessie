import type { PrismaClient } from '@prisma/client'
import {
  freshTeamAuthority,
  isDeepWaterRunVisible,
  loadDeepWaterOriginDestination,
  readDeepWaterBriefRun,
  resolveDisclosureViewer,
  type DeepWaterBriefRun,
} from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { findThreadForUser } from './message-read-state.js'

/**
 * The one door a person's read of a DeepWater research takes in the API
 * (Water plan amendments N6): load the run, resolve the viewer from a fresh
 * UOA decision, and ask `isDeepWaterRunVisible` — the predicate the list,
 * detail, brief, card, artifact downloads and Copy markdown all share. A run
 * the viewer may not see answers exactly like a run that does not exist, so a
 * research id never confirms that research to someone outside it.
 */

export type DeepWaterRunAccessDeps = {
  prisma: PrismaClient
}

export type DeepWaterRunViewerInput = {
  organizationId: string
  userId: string
  /** The request's own UOA identity, when the session carries one. */
  uoaIdentity?: UoaSessionIdentity | undefined
  runId: string
}

/** The run, when this person may see it; otherwise null. */
export const loadVisibleDeepWaterRun = async (
  deps: DeepWaterRunAccessDeps,
  input: DeepWaterRunViewerInput,
): Promise<DeepWaterBriefRun | null> => {
  const { prisma } = deps
  const { scope } = await freshTeamAuthority()
  if (scope.organizationId !== input.organizationId || scope.principalKind !== 'user'
    || scope.principalId !== input.userId) return null
  const run = await readDeepWaterBriefRun(prisma, { organizationId: input.organizationId, runId: input.runId })
  if (!run || run.teamId !== scope.teamId) return null

  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId,
    { uoaIdentity: input.uoaIdentity })
  const [originThread, originDestination] = await Promise.all([
    run.threadId === null
      ? Promise.resolve(null)
      : findThreadForUser(prisma, run.threadId, input.userId, input.organizationId),
    loadDeepWaterOriginDestination(prisma, { organizationId: input.organizationId, threadId: run.threadId }),
  ])
  const visible = isDeepWaterRunVisible({
    run,
    viewerUserId: input.userId,
    viewer,
    originThreadReachable: originThread !== null,
    originDestination,
  })
  await freshTeamAuthority()
  return visible ? run : null
}
