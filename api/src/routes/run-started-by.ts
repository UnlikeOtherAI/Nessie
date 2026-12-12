import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { readTaskSetRunManualDelivery, selectedTeamIdOf } from '@nessie/db'
import { canReadTemporaryDelegationRun } from '@nessie/team-admin'
import { createApiResponse, parseInput } from '../lib/api.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { loadRunForActor } from '../services/run-access.js'
import { canUserReadRunBasis } from '../services/run-disclosure.js'
import { createManagedRunSourceReader, type ManagedRunSource } from '../services/managed-run-source.js'
import { createTriggerReader } from './trigger-readable.js'
import type { RouteDeps } from './types.js'

/** Display provenance only. Admission continues to use the primary receipt. */
export const loadRunStartedBy = async (
  deps: RouteDeps,
  actor: AuthorizedActionContext,
  firstRunId: string,
) => {
  if (actor.actor.actorType !== 'user') return []
  const { prisma } = deps
  const audience = {
    organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId,
    sourceActor: actor,
    uoaIdentity: actor.actionContext.uoaIdentity,
  }
  const readTrigger = createTriggerReader(deps)
  const managedSources = createManagedRunSourceReader(deps, actor)
  const visited = new Set<string>()
  type TriggerSource = { name: string | null; privateManualStart?: boolean }
  type DisplaySource = { trigger: TriggerSource } | { managedSource: ManagedRunSource }
  const evidence = new Map<string, (TriggerSource & { triggerId: string; deliveryId: string })
    | { managedSource: ManagedRunSource }>()
  const triggerSources = new Map<string, DisplaySource | null>()
  let runId: string | null = firstRunId
  while (runId && !visited.has(runId) && visited.size < 64) {
    visited.add(runId)
    const lineage: {
      agentId: string
      triggerDeliveryId: string | null
      taskSetControllerDeliveryId: string | null
      drainedTriggerDeliveryIds: string[]
      continuationOfRunId: string | null
      restartOfRunId: string | null
      launchParentRunId: string | null
      delegationInvocation: { parentRunId: string } | null
    } | null = await prisma.run.findUnique({
      where: { id: runId, thread: { channel: { organizationId: audience.organizationId } } },
      select: {
        agentId: true, triggerDeliveryId: true, drainedTriggerDeliveryIds: true,
        taskSetControllerDeliveryId: true,
        continuationOfRunId: true, restartOfRunId: true, launchParentRunId: true,
        delegationInvocation: { select: { parentRunId: true } },
      },
    })
    if (!lineage) break
    const accessible = await loadRunForActor(prisma, runId, audience)
    if (!accessible) {
      // A specialist's temporary job has a run-detail view even though its
      // thread is private. This grant exposes only its separately checked parent.
      const invocation: { parentRunId: string } | null = lineage.delegationInvocation
      if (!invocation || !await canReadTemporaryDelegationRun(prisma, actor, lineage.agentId, runId)) break
      runId = invocation.parentRunId
      continue
    }
    if ((accessible.principalUserId && accessible.principalUserId !== audience.userId)
      || !await canUserReadRunBasis(prisma, { ...audience, runId })) break
    if (!await findThreadForUser(
      prisma, accessible.threadId, audience.userId, audience.organizationId, audience.teamId,
      audience.uoaIdentity, actor.actionContext.uoaTeamRoles, actor,
    )) break

    const taskSetDelivery = lineage.taskSetControllerDeliveryId
      ? await readTaskSetRunManualDelivery(prisma, { ...audience, runId })
      : null
    const ids = [...new Set([
      ...lineage.drainedTriggerDeliveryIds,
      ...(lineage.triggerDeliveryId ? [lineage.triggerDeliveryId] : []),
      ...(taskSetDelivery ? [taskSetDelivery] : []),
    ])].filter((id) => !evidence.has(id))
    if (ids.length) {
      const receipts = await prisma.agentTriggerDelivery.findMany({
        where: { id: { in: ids } },
        select: { id: true, triggerId: true },
      })
      const triggerIds = new Map(receipts.map((receipt) => [receipt.id, receipt.triggerId]))
      for (const deliveryId of ids) {
        const triggerId = triggerIds.get(deliveryId)
        if (!triggerId) continue
        if (!triggerSources.has(triggerId)) {
          const readable = await readTrigger(actor, triggerId)
          if (readable) {
            triggerSources.set(triggerId, { trigger: {
              name: readable.record.name ?? null,
              ...(readable.record.privateManualStart ? { privateManualStart: true } : {}),
            } })
          } else {
            const managedSource = await managedSources.forTrigger(triggerId)
            triggerSources.set(triggerId, managedSource ? { managedSource } : null)
          }
        }
        const source = triggerSources.get(triggerId)
        if (source) evidence.set(deliveryId, 'trigger' in source
          ? { deliveryId, triggerId, ...source.trigger } : source)
      }
    }
    runId = lineage.continuationOfRunId ?? lineage.restartOfRunId ?? lineage.delegationInvocation?.parentRunId
      ?? lineage.launchParentRunId
  }
  return [...evidence.values()]
}

const RunParams = z.object({ runId: z.string().uuid() })

export const registerRunStartedByRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/agents/runs/:runId/started-by', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(RunParams, request.params, reply, 'params')
    if (!params) return reply
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse(await loadRunStartedBy(deps, actor, params.runId))
  })
}
