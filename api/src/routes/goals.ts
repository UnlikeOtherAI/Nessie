import { requestRecord } from '../lib/request-input.js'
import { prepareCheckpointEvidence } from '@nessie/worker/checkpoint-admission'
import type { FastifyInstance } from 'fastify'
import { GoalOwnerSchema, CreateGoalSchema, UpdateGoalSchema } from '@nessie/schemas'
import { createConversationGoal, getGoal, updateGoal, requireGoalOwner,
  publishConversationUpdated, OutcomeJobError, activateTicketGoal } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export const registerGoalRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const announce = async (context: Parameters<typeof requireGoalOwner>[1],
    owner: Parameters<typeof requireGoalOwner>[2]) => {
    const { agentId, threadId } = await requireGoalOwner(deps.prisma, context, owner)
    const thread = await deps.prisma.thread.findUniqueOrThrow({ where: { id: threadId }, select: { channelId: true } })
    await publishConversationUpdated(deps.realtimeHub, { agentId, threadId, channelId: thread.channelId })
      .catch(() => { app.log.warn('Goal state committed; conversation announcement failed') })
  }
  const fail = (reply: Parameters<typeof sendApiError>[0], error: unknown) => {
    if (error instanceof OutcomeJobError) return sendApiError(reply, error.statusCode, error.code, error.message)
    if (typeof error === 'object' && error && 'code' in error && error.code === 'P2002') {
      return sendApiError(reply, 409, 'GOAL_THREAD_OWNED', 'An unfinished goal already owns this thread')
    }
    throw error
  }
  app.post('/api/v1/tasks/goals', async (request, reply) => {
    const context = deps.requireActorContext(request, reply)
    if (!context || !deps.requireUserActor(context, reply)) return reply
    const body = parseInput(CreateGoalSchema, request.body, reply)
    if (!body) return reply
    try {
      const goal = await createConversationGoal(deps.prisma, context, body)
      await announce(context, goal.owner)
      return createApiResponse(goal)
    } catch (error) { return fail(reply, error) }
  })
  app.post('/api/v1/tasks/goals/ticket_work/:id/activate', async (request, reply) => {
    const context = deps.requireActorContext(request, reply)
    if (!context || !deps.requireUserActor(context, reply)) return reply
    const owner = parseInput(GoalOwnerSchema, { kind: 'ticket_work', ...(requestRecord.parse(request.params)) }, reply, 'params')
    if (!owner) return reply
    try {
      const goal = await activateTicketGoal(deps.prisma, context, owner.id)
      await announce(context, owner)
      return createApiResponse(goal)
    } catch (error) { return fail(reply, error) }
  })
  app.get('/api/v1/tasks/goals/:kind/:id', async (request, reply) => {
    const context = deps.requireActorContext(request, reply)
    if (!context || !deps.requireUserActor(context, reply)) return reply
    const owner = parseInput(GoalOwnerSchema, request.params, reply, 'params')
    if (!owner) return reply
    try { return createApiResponse(await getGoal(deps.prisma, context, owner)) }
    catch (error) { return fail(reply, error) }
  })
  app.post('/api/v1/tasks/goals/:kind/:id', async (request, reply) => {
    const context = deps.requireActorContext(request, reply)
    if (!context || !deps.requireUserActor(context, reply)) return reply
    const owner = parseInput(GoalOwnerSchema, request.params, reply, 'params')
    const body = parseInput(UpdateGoalSchema, request.body, reply)
    if (!owner || !body) return reply
    try {
      const goal = await updateGoal(deps.prisma, context, owner, body, 'user', undefined,
        prepareCheckpointEvidence(deps.prisma, deps.humanAuthority))
      await announce(context, owner)
      return createApiResponse(goal)
    } catch (error) { return fail(reply, error) }
  })
}
