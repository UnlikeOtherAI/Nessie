import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import {
  CreatePlanBodySchema,
  CreatePlanStepBodySchema,
  PlanRecordSchema,
  PlanStepRecordSchema,
} from '../contracts/plans-mailbox.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  addPlanStep,
  createPlan,
  getPlan,
  listPlans,
  PLAN_ERROR_CODES,
  PlanError,
} from '../services/plans.js'
import type { RouteDeps } from './types.js'

export const registerPlanRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps

  app.get('/api/v1/agents/plans', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const query = scalarQuery.parse(request.query)
    const plans = await listPlans(
      prisma,
      actorContext.tenant.organizationId,
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
      {
        agentId: query.agentId, sourceActor: actorContext,
        teamId: selectedTeamIdOf(actorContext.tenant),
        status:
          query.status &&
          ['draft', 'active', 'waiting', 'completed', 'failed', 'cancelled'].includes(query.status)
            ? (query.status as 'active' | 'cancelled' | 'completed' | 'draft' | 'failed' | 'waiting')
            : undefined,
      },
    )
    return createApiResponse(PlanRecordSchema.array().parse(plans))
  })

  app.post('/api/v1/agents/plans', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const body = parseInput(CreatePlanBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const plan = await createPlan(prisma, actorContext, body)
    if (!plan) return sendApiError(reply, 404, 'PLAN_REFERENCE_NOT_FOUND', 'Plan reference not found')
    return reply.code(201).send(createApiResponse(PlanRecordSchema.parse(plan)))
  })

  app.get('/api/v1/agents/plans/:planId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { planId } = routeParams(request.params, 'planId')
    const plan = await getPlan(
      prisma,
      actorContext.tenant.organizationId,
      planId,
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
      selectedTeamIdOf(actorContext.tenant), actorContext,
    )
    if (!plan) {
      sendApiError(reply, 404, 'PLAN_NOT_FOUND', 'Plan not found')
      return reply
    }

    return createApiResponse({
      plan: PlanRecordSchema.parse(plan.plan),
      steps: PlanStepRecordSchema.array().parse(plan.steps),
    })
  })

  app.post('/api/v1/agents/plans/:planId/steps', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const body = parseInput(CreatePlanStepBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { planId } = routeParams(request.params, 'planId')
    let step
    try {
      step = await addPlanStep(prisma, actorContext, planId, body)
    }
    catch (error) {
      if (error instanceof PlanError && error.code === PLAN_ERROR_CODES.STEP_SEQUENCE_CONFLICT) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      throw error
    }
    if (!step) {
      sendApiError(reply, 404, 'PLAN_NOT_FOUND', 'Plan not found')
      return reply
    }

    return reply.code(201).send(createApiResponse(PlanStepRecordSchema.parse(step)))
  })
}
