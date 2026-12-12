import type { PrismaClient } from '@prisma/client'
import {
  isDeepWaterRunVisible,
  loadDeepWaterOriginDestination,
  readDeepWaterBriefRun,
  resolveDisclosureViewer,
  resolveLiveEntitlements,
  type DeepWaterBriefRun,
  type UoaAssuranceResolver,
} from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { findThreadForUser } from './message-read-state.js'
import { requestUoaReadOf } from './request-uoa-read.js'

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
  uoaAssuranceResolver?: UoaAssuranceResolver
  /** Test seam for the live UOA membership read, as the knowledge routes have. */
  resolveLiveEntitlements?: typeof resolveLiveEntitlements
}

export type DeepWaterRunViewerInput = {
  /** The original admitted request actor; serialization loses its custody receipt. */
  actorContext: AuthorizedActionContext
  runId: string
}

/** The run, when this person may see it; otherwise null. */
export const loadVisibleDeepWaterRun = async (
  deps: DeepWaterRunAccessDeps,
  input: DeepWaterRunViewerInput,
): Promise<DeepWaterBriefRun | null> => {
  const { prisma } = deps
  const { actorContext } = input
  const organizationId = actorContext.tenant.organizationId
  const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  const userId = actorContext.actor.actorId
  const uoaIdentity = actorContext.actionContext.uoaIdentity
  if (actorContext.actor.actorType !== 'user' || !teamId) return null
  const run = await readDeepWaterBriefRun(prisma, { organizationId, runId: input.runId })
  if (!run || run.teamId !== teamId) return null

  // One live decision serves both the viewer's scopes and nothing else here;
  // an unavailable UOA answer is a denial, never a cached allow.
  const liveEntitlements = await (deps.resolveLiveEntitlements ?? resolveLiveEntitlements)(prisma, {
    organizationId,
    userId,
    uoaIdentity,
    uoaReadScope: requestUoaReadOf(actorContext),
  }, { assuranceResolver: deps.uoaAssuranceResolver })
  if (liveEntitlements.kind === 'denied') return null
  const viewer = await resolveDisclosureViewer(prisma, organizationId, userId, {
    liveEntitlements,
    requiredScopes: run.sourceScopes,
    teamId,
    sourceActor: actorContext,
  })
  if (viewer.kind === 'denied') return null
  const [originThread, originDestination] = await Promise.all([
    run.threadId === null
      ? Promise.resolve(null)
      : findThreadForUser(
        prisma, run.threadId, userId, organizationId, teamId, uoaIdentity, undefined, actorContext,
      ),
    loadDeepWaterOriginDestination(prisma, { organizationId, threadId: run.threadId }),
  ])
  const visible = isDeepWaterRunVisible({
    run,
    viewerUserId: userId,
    viewer,
    originThreadReachable: originThread !== null,
    originDestination,
  })
  return visible ? run : null
}
