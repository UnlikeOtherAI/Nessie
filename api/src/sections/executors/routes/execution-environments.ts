import type { FastifyInstance } from 'fastify'
import { isSuperAdminUser } from '@nessie/mcp-manage'
import { z } from 'zod'

import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import {
  CreateExecutionEnvironmentTemplateBodySchema,
  ExecutionEnvironmentInstanceRecordSchema,
  ExecutionEnvironmentTemplateRecordSchema,
  ExecutionLeaseRecordSchema,
  ExecutionRunnerRecordSchema,
  ExecutionUsageLedgerRecordSchema,
  LaunchExecutionEnvironmentBodySchema,
} from '../contracts/execution.js'
import type { ExecutorsSectionDeps } from '../deps.js'
import { requestExecutionEnvironmentTermination } from '../services/execution-control-plane.js'
import {
  createExecutionEnvironmentTemplate,
  EXECUTION_ENVIRONMENT_ERROR_CODES,
  ExecutionEnvironmentError,
  listExecutionEnvironmentInstances,
  listExecutionEnvironmentTemplates,
  listExecutionLeases,
  listExecutionRunners,
  listExecutionUsageLedger,
  requestExecutionEnvironmentLaunch,
} from '../services/execution-environments.js'

const InstanceParamsSchema = z.object({ instanceId: NonEmptyStringSchema })
const InstanceListQuerySchema = z.object({ workflowRunId: z.string().optional() })
const UsageLedgerQuerySchema = z.object({
  instanceId: z.string().optional(),
  workflowRunId: z.string().optional(),
})
const LeaseListQuerySchema = z.object({ instanceId: z.string().optional() })

export const registerExecutionEnvironmentRoutes = (
  app: FastifyInstance,
  deps: ExecutorsSectionDeps,
): void => {
  const { prisma, requireActorContext, requireOwner } = deps

  app.get('/environments/templates', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const templates = await listExecutionEnvironmentTemplates(
      prisma,
      actorContext.tenant.organizationId,
    )
    return createApiResponse(
      ExecutionEnvironmentTemplateRecordSchema.array().parse(templates),
    )
  })

  app.post('/environments/templates', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const body = parseInput(CreateExecutionEnvironmentTemplateBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    let template
    try {
      template = await createExecutionEnvironmentTemplate(prisma, actorContext, body)
    } catch (error) {
      if (
        error instanceof ExecutionEnvironmentError
        && error.code === EXECUTION_ENVIRONMENT_ERROR_CODES.CHANNEL_NOT_FOUND
      ) {
        sendApiError(reply, 404, error.code, error.message)
        return reply
      }
      throw error
    }

    return reply
      .code(201)
      .send(createApiResponse(ExecutionEnvironmentTemplateRecordSchema.parse(template)))
  })

  app.get('/environments/instances', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const query = parseInput(InstanceListQuerySchema, request.query, reply, 'query')
    if (!query) {
      return reply
    }
    const instances = await listExecutionEnvironmentInstances(
      prisma,
      {
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      },
      {
        workflowRunId: query.workflowRunId,
      },
    )
    return createApiResponse(
      ExecutionEnvironmentInstanceRecordSchema.array().parse(instances),
    )
  })

  app.post('/environments/instances', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const body = parseInput(LaunchExecutionEnvironmentBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    let instance
    try {
      instance = await requestExecutionEnvironmentLaunch(prisma, actorContext, body)
    } catch (error) {
      if (error instanceof ExecutionEnvironmentError) {
        sendApiError(reply, 404, error.code, error.message)
        return reply
      }
      throw error
    }

    if (!instance) {
      sendApiError(
        reply,
        404,
        'EXECUTION_ENVIRONMENT_TEMPLATE_NOT_FOUND',
        'Execution environment template not found or disabled',
      )
      return reply
    }

    return reply
      .code(202)
      .send(createApiResponse(ExecutionEnvironmentInstanceRecordSchema.parse(instance)))
  })

  app.post('/environments/instances/:instanceId/terminate', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const params = parseInput(InstanceParamsSchema, request.params, reply, 'params')
    if (!params) {
      return reply
    }
    const { instanceId } = params
    const instance = await requestExecutionEnvironmentTermination(prisma, actorContext, {
      instanceId,
    })
    if (!instance) {
      sendApiError(
        reply,
        404,
        'EXECUTION_ENVIRONMENT_INSTANCE_NOT_FOUND',
        'Execution environment instance not found',
      )
      return reply
    }

    return reply
      .code(202)
      .send(createApiResponse(ExecutionEnvironmentInstanceRecordSchema.parse(instance)))
  })

  app.get('/environments/usage-ledger', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const query = parseInput(UsageLedgerQuerySchema, request.query, reply, 'query')
    if (!query) {
      return reply
    }
    const usage = await listExecutionUsageLedger(prisma, actorContext.tenant.organizationId, {
      instanceId: query.instanceId,
      workflowRunId: query.workflowRunId,
    })
    return createApiResponse(ExecutionUsageLedgerRecordSchema.array().parse(usage))
  })

  app.get('/environments/runners', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    // Shared host runners carry no tenant, so only the instance administrator
    // sees the fleet; an org owner sees their own organisation's runners.
    const runners = await listExecutionRunners(prisma, actorContext.tenant.organizationId, {
      includeInstanceFleet: await isSuperAdminUser(prisma, actorContext),
    })
    return createApiResponse(ExecutionRunnerRecordSchema.array().parse(runners))
  })

  app.get('/environments/leases', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const query = parseInput(LeaseListQuerySchema, request.query, reply, 'query')
    if (!query) {
      return reply
    }
    const leases = await listExecutionLeases(prisma, actorContext.tenant.organizationId, {
      instanceId: query.instanceId,
    })
    return createApiResponse(ExecutionLeaseRecordSchema.array().parse(leases))
  })
}
