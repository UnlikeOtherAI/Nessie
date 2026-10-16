import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { ExecutorSharingUpdateSchema, ExecutorSharingViewSchema } from '@nessie/schemas'
import { getExecutorSharing, prepareExecutorAuthorizationRead, updateExecutorSharing } from '@nessie/executor-manage'
import {
  consumePreparedLiveTeamPeople, listLiveTeamPeopleWithNames, prepareLiveTeamPeopleWithNames,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { AgentToolPolicyError } from '../services/agent-tool-policy.js'
import { applyExecutorAgentAccessChange } from './executor-agent-access-change.js'
import { sendExecutorError } from './executor-route-errors.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import { notifyExecutorLeaseChanges } from './executor-leases.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ executorId: z.string().uuid() }).strict()
const Query = z.object({ teamId: z.string().uuid() }).strict()
const AgentChange = z.object({ agentId: z.string().uuid(), state: z.enum(['allowed', 'denied']) }).strict()

export const registerExecutorSharingRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/executors/:executorId/sharing', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply)
    const query = parseInput(Query, request.query, reply)
    if (!params || !query) return reply
    try {
      const people = await listLiveTeamPeopleWithNames(deps.prisma, {
        organizationId: actor.tenant.organizationId,
        teamId: query.teamId,
        userId: actor.actor.actorId,
        uoaIdentity: actor.actionContext.uoaIdentity,
      })
      return createApiResponse(ExecutorSharingViewSchema.parse(
        await getExecutorSharing(deps.prisma, actor, params.executorId, query.teamId, people),
      ))
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.put('/api/executors/:executorId/sharing', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply)
    const body = parseInput(ExecutorSharingUpdateSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      const receipt = await prepareLiveTeamPeopleWithNames(deps.prisma, {
        organizationId: actor.tenant.organizationId,
        teamId: body.teamId,
        userId: actor.actor.actorId,
        uoaIdentity: actor.actionContext.uoaIdentity,
      })
      const authorizationRead = await prepareExecutorAuthorizationRead(deps.prisma, actor)
      const authorizeCurrentTeamPeople = async (tx: Prisma.TransactionClient, input: {
        actorUserId: string
        organizationId: string
        subjectUserId: string
        teamId: string
        uoaIdentity: typeof actor.actionContext.uoaIdentity
      }) => {
        const people = await consumePreparedLiveTeamPeople(tx, receipt, {
          organizationId: input.organizationId, teamId: input.teamId,
          userId: input.actorUserId, uoaIdentity: input.uoaIdentity,
        })
        const currentActor = people.find((person) => person.userId === input.actorUserId)
        if (!currentActor) return null
        return {
          actor: currentActor,
          subject: people.find((person) => person.userId === input.subjectUserId) ?? null,
        }
      }
      const endedLeases = await updateExecutorSharing(deps.prisma, actor, { ...params, ...body },
        authorizationRead, authorizeCurrentTeamPeople)
      await notifyExecutorLeaseChanges(deps, request.log, endedLeases)
      await notifyExecutorStatus(deps, request.log, params.executorId, actor.tenant.organizationId)
      return createApiResponse({ updated: true })
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.put('/api/executors/:executorId/agents', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply)
    const body = parseInput(AgentChange, request.body, reply)
    if (!params || !body) return reply
    try {
      await applyExecutorAgentAccessChange(deps, request.log, actor, { ...params, ...body })
      return createApiResponse({ updated: true })
    } catch (error) {
      if (error instanceof AgentToolPolicyError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
