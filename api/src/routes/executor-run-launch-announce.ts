import type { FastifyBaseLogger } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { emitAuditEvent } from '../services/audit.js'
import type { ExecutorRunLaunchResult } from '../services/executor-run-launch.js'
import { publishMessageNew } from '../services/message-delivery.js'
import { notifyExecutorLeaseChanges } from './executor-leases.js'
import type { RouteDeps } from './types.js'

/**
 * What every person-directed executor launch says once it has committed: the
 * launch message to the conversation's audience, the audit entry, and the
 * lease the launcher's own composer shows. The composer's Run on executor and
 * Dev's New session (`executor-session-starts.ts`) both launch through
 * `launchExecutorRun` and announce through here.
 */
export const announceExecutorRunLaunch = async (
  deps: Pick<RouteDeps, 'buildChannelRealtimeScopes' | 'prisma' | 'realtimeHub'>,
  log: FastifyBaseLogger,
  actorContext: AuthorizedActionContext,
  launched: Extract<ExecutorRunLaunchResult, { kind: 'launched' }>,
): Promise<void> => {
  const { buildChannelRealtimeScopes, prisma, realtimeHub } = deps
  // The channel's visibility decides whether this announcement can use
  // broad activity lanes, so it is read rather than inferred from the run.
  const launchChannel = await prisma.channel.findUnique({
    select: { systemChannelType: true, visibility: true },
    where: { id: launched.channelId },
  })
  await publishMessageNew({ buildChannelRealtimeScopes, realtimeHub }, {
    channel: {
      id: launched.channelId,
      organizationId: actorContext.tenant.organizationId,
      systemChannelType: launchChannel?.systemChannelType,
      visibility: launchChannel?.visibility,
    },
    message: {
      content: launched.message.content,
      id: launched.message.id,
      role: launched.message.role,
      userId: actorContext.actor.actorId,
    },
    threadId: launched.message.threadId,
  })
  await emitAuditEvent(prisma, {
    action: 'executor.run.launched',
    actorContext,
    metadata: {
      agentId: launched.agentId,
      bindingIds: launched.bindings.map((binding) => binding.bindingId),
      operationKeys: launched.bindings.map((binding) => binding.operationKey),
      runId: launched.runId,
    },
    outcome: 'success',
    resourceId: launched.runId,
    resourceType: 'executor_run',
  })
  // The launcher's own composer shows the lease it just opened (and drops
  // any it replaced) without waiting for a refetch.
  if (launched.lease) await notifyExecutorLeaseChanges(deps, log, [launched.lease])
}
