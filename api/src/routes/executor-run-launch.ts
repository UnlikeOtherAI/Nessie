import type { FastifyInstance } from 'fastify'
import { ExecutorRunLaunchBodySchema, ExecutorRunLaunchSchema } from '../contracts/executors.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import { assertRunCreditBudgetAuthorizer } from '../services/run-credit-budget-authorization.js'
import { launchExecutorRun } from '../services/executor-run-launch.js'
import { publishMessageNew } from '../services/message-delivery.js'
import { notifyExecutorLeaseChanges } from './executor-leases.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

type ExecutorRunLaunchRouteDeps = Pick<
  RouteDeps,
  'buildChannelRealtimeScopes' | 'prisma' | 'realtimeHub' | 'requireActorContext' | 'requireUserActor'
>

/** Registers human-directed executor run creation and its transport effects. */
export const registerExecutorRunLaunchRoute = (app: FastifyInstance, deps: ExecutorRunLaunchRouteDeps): void => {
  const { buildChannelRealtimeScopes, prisma, realtimeHub, requireActorContext, requireUserActor } = deps

  /**
   * Select an opaque availability choice before a run exists, then create and
   * bind the exact run in one transaction. This is deliberately distinct from
   * asynchronous ordinary-message orchestration.
   */
  app.post('/api/threads/:threadId/executor-runs', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(ExecutorRunLaunchBodySchema, request.body, reply)
    if (!body) return reply
    if (body.creditBudgetIntent) {
      try {
        await assertRunCreditBudgetAuthorizer(prisma, actorContext)
      } catch (error) {
        if (error instanceof UoaBillingError) {
          sendApiError(reply, error.statusCode, error.code, error.message)
          return reply
        }
        throw error
      }
    }
    const { threadId } = request.params as { threadId: string }
    try {
      const launched = await launchExecutorRun(prisma, actorContext, { ...body, threadId })
      if (launched.kind === 'thread_not_found') {
        sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
        return reply
      }
      if (launched.kind === 'agent_unavailable') {
        sendApiError(reply, 404, 'EXECUTOR_AGENT_UNAVAILABLE', 'The selected agent is unavailable in this channel')
        return reply
      }
      if (launched.kind === 'thread_busy') {
        sendApiError(reply, 409, 'RUN_THREAD_BUSY', 'That agent already has active work in this thread')
        return reply
      }
      // Visibility chooses whether this announcement can use broad activity
      // lanes, so read it rather than inferring it from the run.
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
      // The launcher's composer sees the new lease without waiting for a refetch.
      if (launched.lease) {
        await notifyExecutorLeaseChanges({ realtimeHub }, request.log, [launched.lease])
      }
      return reply.code(201).send(createApiResponse(ExecutorRunLaunchSchema.parse({
        bindings: launched.bindings,
        messageId: launched.message.id,
        runId: launched.runId,
        taskId: launched.taskId,
      })))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
