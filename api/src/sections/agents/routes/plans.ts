import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import {
  createApiResponse,
  parseInput,
  parseRequest,
  sendApiError,
  sendCreated,
} from '../../../platform/http.js'
import {
  CreatePlanBodySchema,
  CreatePlanStepBodySchema,
  PlanRecordSchema,
  PlanStatusSchema,
  PlanStepRecordSchema,
} from '../contracts/plans.js'
import type { AgentsSectionDeps } from '../deps.js'
import {
  addPlanStep,
  createPlan,
  getPlan,
  listPlans,
  PLAN_ERROR_CODES,
  PlanError,
} from '../services/plans.js'

const PlanParamsSchema = z.object({ planId: z.string().min(1) })
const ListPlansQuerySchema = z.object({
  agentId: z.string().min(1).optional(),
  status: z.string().optional(),
})

export const registerPlanRoutes = (
  app: FastifyInstance,
  deps: Pick<AgentsSectionDeps, 'prisma' | 'requireActorContext' | 'requireOwner'>,
): void => {
  const { prisma, requireActorContext, requireOwner } = deps

  app.get('/plans', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const query = parseInput(ListPlansQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const parsedStatus = query.status ? PlanStatusSchema.safeParse(query.status) : null
    const plans = await listPlans(
      prisma,
      actorContext.tenant.organizationId,
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
      {
        agentId: query.agentId,
        status: parsedStatus?.success ? parsedStatus.data : undefined,
      },
    )
    return createApiResponse(PlanRecordSchema.array().parse(plans))
  })

  app.post('/plans', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const body = parseInput(CreatePlanBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const plan = await createPlan(prisma, actorContext, body)
    return sendCreated(reply, PlanRecordSchema.parse(plan))
  })

  app.get('/plans/:planId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest({ params: PlanParamsSchema }, request, reply)
    if (!parsed) return reply
    const { planId } = parsed.params
    const plan = await getPlan(
      prisma,
      actorContext.tenant.organizationId,
      planId,
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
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

  app.post('/plans/:planId/steps', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest(
      { body: CreatePlanStepBodySchema, params: PlanParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { planId } } = parsed
    let step
    try {
      step = await addPlanStep(prisma, actorContext.tenant.organizationId, planId, body)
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

    return sendCreated(reply, PlanStepRecordSchema.parse(step))
  })
}
