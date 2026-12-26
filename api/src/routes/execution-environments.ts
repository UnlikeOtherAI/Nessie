import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { isSuperAdminUser } from '@nessie/mcp-manage'

import {
  CreateExecutionEnvironmentTemplateBodySchema,
  ExecutionEnvironmentInstanceRecordSchema,
  ExecutionEnvironmentTemplateRecordSchema,
  ExecutionLeaseRecordSchema,
  ExecutionRunnerRecordSchema,
  ExecutionUsageLedgerRecordSchema,
  LaunchExecutionEnvironmentBodySchema,
} from '../contracts/execution.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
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
import type { RouteDeps } from './types.js'

export const registerExecutionEnvironmentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps

  app.get('/api/v1/executors/execution-environment-templates', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const templates = await listExecutionEnvironmentTemplates(
      prisma,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
    )
    return createApiResponse(
      ExecutionEnvironmentTemplateRecordSchema.array().parse(templates),
    )
  })

  app.post('/api/v1/executors/execution-environment-templates', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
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

  app.get('/api/v1/executors/execution-environment-instances', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const query = scalarQuery.parse(request.query)
    const instances = await listExecutionEnvironmentInstances(
      prisma,
      {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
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

  app.post('/api/v1/executors/execution-environment-instances', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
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

  app.post('/api/v1/executors/execution-environment-instances/:instanceId/terminate', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { instanceId } = routeParams(request.params, 'instanceId')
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

  app.get('/api/v1/executors/execution-usage-ledger', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const query = scalarQuery.parse(request.query)
    const usage = await listExecutionUsageLedger(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    }, {
      instanceId: query.instanceId,
      workflowRunId: query.workflowRunId,
    })
    return createApiResponse(ExecutionUsageLedgerRecordSchema.array().parse(usage))
  })

  app.get('/api/v1/executors/execution-runners', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    // Shared host runners carry no tenant, so only the instance administrator
    // sees the fleet; an org owner sees their own organisation's runners.
    const runners = await listExecutionRunners(prisma, actorContext.tenant.organizationId, {
      includeInstanceFleet: await isSuperAdminUser(prisma, actorContext),
    })
    return createApiResponse(ExecutionRunnerRecordSchema.array().parse(runners))
  })

  app.get('/api/v1/executors/execution-leases', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const query = scalarQuery.parse(request.query)
    const leases = await listExecutionLeases(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    }, {
      instanceId: query.instanceId,
    })
    return createApiResponse(ExecutionLeaseRecordSchema.array().parse(leases))
  })
}
