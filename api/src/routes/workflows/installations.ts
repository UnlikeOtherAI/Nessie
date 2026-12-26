import { routeParams } from '../../lib/request-input.js'
import { randomUUID } from 'node:crypto'
import {
  auditWorkflowMutation,
  WorkflowRunOverlapError,
  workflowTriggerTypeRefusal,
} from '@nessie/team-admin'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'

import { AgentTriggerRecordSchema, CreateWorkflowTriggerBodySchema } from '../../contracts/triggers.js'
import {
  CreateWorkflowRunBodySchema,
  InstallWorkflowTemplateBodySchema,
  UpdateWorkflowInstallationBodySchema,
  WorkflowInstallationRecordSchema,
  WorkflowListQuerySchema,
  WorkflowRunRecordSchema,
} from '../../contracts/workflows.js'
import { discloseWorkflowRunTriggerRefs } from '../../services/manual-start-visibility.js'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { createWorkflowTrigger, listWorkflowInstallationTriggers } from '../../services/triggers.js'
import {
  WORKFLOW_REFERENCE_ERROR_CODES,
  WorkflowReferenceError,
} from '../../services/workflow-references.js'
import { createWorkflowRun, listWorkflowRuns } from '../../services/workflow-runs.js'
import {
  installWorkflowTemplate,
  listWorkflowInstallations,
  updateWorkflowInstallation,
  WorkflowInstallationLifecycleError,
} from '../../services/workflow-templates.js'
import {
  WorkflowActionError,
  WorkflowSecretWriteError,
} from '../../services/workflow-validation.js'
import {
  canActorReadWorkflowInstallation,
  canActorStartWorkflowRun,
  isWorkflowAdmin,
  workflowInstallationEntitlementFilter,
} from '../../services/workflow-entitlement.js'
import type { RouteDeps } from '../types.js'

/** W19: pause/resume/uninstall and install are org admin-or-owner actions. */
const requireWorkflowAdmin = (
  actorContext: Parameters<typeof isWorkflowAdmin>[0],
  reply: Parameters<typeof sendApiError>[0],
): boolean => {
  if (isWorkflowAdmin(actorContext)) {
    return true
  }
  sendApiError(reply, 403, 'FORBIDDEN', 'Workflow admin access required')
  return false
}

const sendWorkflowSecretWriteError = (
  reply: Parameters<typeof sendApiError>[0],
  error: WorkflowSecretWriteError,
): void => {
  const detail = error.violations
    .map((violation) => `${violation.path}: ${violation.reason}`)
    .join('; ')
  sendApiError(
    reply,
    400,
    'WORKFLOW_BINDING_SECRET_INVALID',
    `Workflow bindings/config cannot store caller-supplied secrets — ${detail}`,
  )
}

const installationIdFrom = (request: { params: unknown }): string =>
  routeParams(request.params, 'installationId').installationId

export const registerWorkflowInstallationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, isWorkflowInstallationAccessibleToActor } = deps

  app.post('/api/v1/workflows/:workflowTemplateId/install', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireWorkflowAdmin(actorContext, reply)) {
      return reply
    }

    const body = parseInput(InstallWorkflowTemplateBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { workflowTemplateId } = routeParams(request.params, 'workflowTemplateId')
    let installation
    try {
      installation = await installWorkflowTemplate(
        prisma,
        actorContext,
        workflowTemplateId,
        body,
      )
    } catch (error) {
      if (error instanceof WorkflowActionError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      if (error instanceof WorkflowSecretWriteError) {
        sendWorkflowSecretWriteError(reply, error)
        return reply
      }
      if (error instanceof WorkflowInstallationLifecycleError) {
        sendApiError(
          reply,
          409,
          'WORKFLOW_INSTALLATION_STATUS_CONFLICT',
          'active and status describe different states; send one consistent lifecycle',
        )
        return reply
      }
      if (
        error instanceof WorkflowReferenceError
        && error.code === WORKFLOW_REFERENCE_ERROR_CODES.CHANNEL_NOT_FOUND
      ) {
        sendApiError(
          reply,
          404,
          'WORKFLOW_INSTALLATION_CHANNEL_NOT_FOUND',
          'Workflow installation channel not found',
        )
        return reply
      }
      throw error
    }

    if (!installation) {
      sendApiError(reply, 404, 'WORKFLOW_TEMPLATE_NOT_FOUND', 'Workflow template not found')
      return reply
    }

    await auditWorkflowMutation(prisma, actorContext, {
      action: 'workflow.installation.installed',
      metadata: { workflowTemplateId },
      resourceId: installation.id,
      resourceType: 'workflow_installation',
      status: installation.status,
    })

    return reply
      .code(201)
      .send(createApiResponse(WorkflowInstallationRecordSchema.parse(installation)))
  })

  app.get('/api/v1/workflows/workflow-installations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const query = parseInput(
      WorkflowListQuerySchema.extend({ installationId: z.string().uuid().optional() }), request.query ?? {}, reply,
    )
    if (!query) {
      return reply
    }

    // W19: members read the installations their entitlement covers — never
    // narrowed by the session claim, only by the explicit channelId filter.
    const entitlementWhere =
      (await workflowInstallationEntitlementFilter(prisma, actorContext)) ?? undefined
    const page = await listWorkflowInstallations(
      prisma,
      actorContext.tenant.organizationId,
      {
        ...query,
        ...(entitlementWhere ? { entitlementWhere } : {}),
      },
    )
    return createApiResponse(WorkflowInstallationRecordSchema.array().parse(page.data), page.meta)
  })

  // W8: pause / resume / disable / re-target. Status was write-once at
  // install; this is the update endpoint that makes `paused` reachable.
  app.patch('/api/v1/workflows/workflow-installations/:installationId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireWorkflowAdmin(actorContext, reply)) {
      return reply
    }

    const body = parseInput(UpdateWorkflowInstallationBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { installationId } = routeParams(request.params, 'installationId')
    let installation
    try {
      installation = await updateWorkflowInstallation(
        prisma,
        actorContext,
        installationId,
        body,
      )
    } catch (error) {
      if (error instanceof WorkflowActionError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      if (error instanceof WorkflowSecretWriteError) {
        sendWorkflowSecretWriteError(reply, error)
        return reply
      }
      if (error instanceof WorkflowInstallationLifecycleError) {
        sendApiError(
          reply,
          409,
          'WORKFLOW_INSTALLATION_STATUS_CONFLICT',
          'active and status describe different states; send one consistent lifecycle',
        )
        return reply
      }
      if (
        error instanceof WorkflowReferenceError
        && error.code === WORKFLOW_REFERENCE_ERROR_CODES.CHANNEL_NOT_FOUND
      ) {
        sendApiError(
          reply,
          404,
          'WORKFLOW_INSTALLATION_CHANNEL_NOT_FOUND',
          'Workflow installation channel not found',
        )
        return reply
      }
      throw error
    }

    if (!installation) {
      sendApiError(reply, 404, 'WORKFLOW_INSTALLATION_NOT_FOUND', 'Workflow installation not found')
      return reply
    }

    await auditWorkflowMutation(prisma, actorContext, {
      action: 'workflow.installation.updated',
      metadata: {
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.status ? { requestedStatus: body.status } : {}),
      },
      resourceId: installation.id,
      resourceType: 'workflow_installation',
      status: installation.status,
    })

    return createApiResponse(WorkflowInstallationRecordSchema.parse(installation))
  })

  app.post('/api/v1/workflows/workflow-installations/:installationId/run', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    // W19: manual start is member-level — the same channel entitlement that
    // lets a member trigger an agent there. 404 (not 403) when the actor has
    // no entitlement at all, so existence does not leak.
    if (!(await canActorStartWorkflowRun(prisma, actorContext, installationIdFrom(request)))) {
      sendApiError(reply, 404, 'WORKFLOW_INSTALLATION_NOT_FOUND', 'Workflow installation not found')
      return reply
    }

    const body = parseInput(CreateWorkflowRunBodySchema, request.body, reply)
    if (!body) {
      return reply
    }
    // Starting what is installed is member-level; running a saved graph nobody
    // has installed is not.
    if (body.useSavedGraph && !requireWorkflowAdmin(actorContext, reply)) {
      return reply
    }

    const { installationId } = routeParams(request.params, 'installationId')
    let workflowRun
    try {
      const idempotencyKey = request.headers['idempotency-key']
      workflowRun = await createWorkflowRun(prisma, actorContext, installationId, body,
        typeof idempotencyKey === 'string' ? idempotencyKey.trim() || randomUUID() : randomUUID())
    } catch (error) {
      // W26: an overlap-policy skip is a conflict, not a not-found.
      if (error instanceof WorkflowActionError || error instanceof WorkflowRunOverlapError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      // Every code below is thrown as the typed `WorkflowReferenceError` by
      // `@nessie/team-admin`'s `workflow-run-references.ts`
      // (`validateWorkflowRunReferences`, reached via
      // `startWorkflowRunForActor`) — matched on `.code`, not on message
      // text, so a reworded message can never silently turn a handled 404
      // into an unhandled 500.
      if (error instanceof WorkflowReferenceError) {
        const workflowRunErrorMap: Record<string, { code: string; message: string }> = {
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_PARENT_RUN_NOT_FOUND]: {
            code: 'WORKFLOW_RUN_PARENT_RUN_NOT_FOUND',
            message: 'Parent run not found',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_PLAN_NOT_FOUND]: {
            code: 'WORKFLOW_RUN_PLAN_NOT_FOUND',
            message: 'Plan not found',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_PLAN_STEP_MISMATCH]: {
            code: 'WORKFLOW_RUN_PLAN_STEP_MISMATCH',
            message: 'Plan step does not belong to the requested plan',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_PLAN_STEP_NOT_FOUND]: {
            code: 'WORKFLOW_RUN_PLAN_STEP_NOT_FOUND',
            message: 'Plan step not found',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_TRIGGER_DELIVERY_MISMATCH]: {
            code: 'WORKFLOW_RUN_TRIGGER_DELIVERY_MISMATCH',
            message: 'Trigger delivery does not belong to the requested trigger',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_TRIGGER_DELIVERY_NOT_FOUND]: {
            code: 'WORKFLOW_RUN_TRIGGER_DELIVERY_NOT_FOUND',
            message: 'Trigger delivery not found',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_TRIGGER_NOT_FOUND]: {
            code: 'WORKFLOW_RUN_TRIGGER_NOT_FOUND',
            message: 'Trigger not found',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_ORIGIN_CHANNEL_NOT_FOUND]: {
            code: 'WORKFLOW_RUN_ORIGIN_CHANNEL_NOT_FOUND',
            message: 'Origin channel not found',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_ORIGIN_THREAD_NOT_FOUND]: {
            code: 'WORKFLOW_RUN_ORIGIN_THREAD_NOT_FOUND',
            message: 'Origin thread not found',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_ORIGIN_THREAD_MISMATCH]: {
            code: 'WORKFLOW_RUN_ORIGIN_THREAD_MISMATCH',
            message: 'Origin thread does not belong to the origin channel',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_ORIGIN_MESSAGE_NOT_FOUND]: {
            code: 'WORKFLOW_RUN_ORIGIN_MESSAGE_NOT_FOUND',
            message: 'Origin message not found',
          },
          [WORKFLOW_REFERENCE_ERROR_CODES.RUN_ORIGIN_MESSAGE_MISMATCH]: {
            code: 'WORKFLOW_RUN_ORIGIN_MESSAGE_MISMATCH',
            message: 'Origin message does not belong to the origin thread',
          },
        }
        const mapped = workflowRunErrorMap[error.code]
        if (mapped) {
          sendApiError(reply, 404, mapped.code, mapped.message)
          return reply
        }
      }
      throw error
    }

    if (!workflowRun) {
      sendApiError(
        reply,
        404,
        'WORKFLOW_INSTALLATION_NOT_FOUND',
        'Workflow installation not found or inactive',
      )
      return reply
    }

    await auditWorkflowMutation(prisma, actorContext, {
      action: 'workflow.run.started',
      metadata: { installationId },
      resourceId: workflowRun.id,
      resourceType: 'workflow_run',
      status: workflowRun.status,
    })

    return reply.code(202).send(createApiResponse(WorkflowRunRecordSchema.parse(workflowRun)))
  })

  app.get('/api/v1/workflows/workflow-installations/:installationId/runs', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!(await canActorReadWorkflowInstallation(prisma, actorContext, installationIdFrom(request)))) {
      sendApiError(reply, 404, 'WORKFLOW_INSTALLATION_NOT_FOUND', 'Workflow installation not found')
      return reply
    }

    const query = parseInput(WorkflowListQuerySchema, request.query ?? {}, reply)
    if (!query) {
      return reply
    }

    const { installationId } = routeParams(request.params, 'installationId')
    const page = await listWorkflowRuns(prisma, actorContext.tenant.organizationId, {
      ...query,
      installationId,
    })
    const runs = await discloseWorkflowRunTriggerRefs(prisma, actorContext, page.data)
    return createApiResponse(WorkflowRunRecordSchema.array().parse(runs), page.meta)
  })

  app.get('/api/v1/workflows/workflow-installations/:installationId/triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { installationId } = routeParams(request.params, 'installationId')
    if (!(await canActorReadWorkflowInstallation(prisma, actorContext, installationId))) {
      sendApiError(reply, 404, 'WORKFLOW_INSTALLATION_NOT_FOUND', 'Workflow installation not found')
      return reply
    }

    const triggers = await listWorkflowInstallationTriggers(prisma, installationId)
    return createApiResponse(AgentTriggerRecordSchema.array().parse(triggers))
  })

  app.post('/api/v1/workflows/workflow-installations/:installationId/triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireWorkflowAdmin(actorContext, reply)) {
      return reply
    }

    const { installationId } = routeParams(request.params, 'installationId')
    if (!(await isWorkflowInstallationAccessibleToActor(actorContext, installationId))) {
      sendApiError(reply, 404, 'WORKFLOW_INSTALLATION_NOT_FOUND', 'Workflow installation not found')
      return reply
    }

    const body = parseInput(CreateWorkflowTriggerBodySchema, request.body, reply)
    if (!body) {
      return reply
    }
    const agentOnly = workflowTriggerTypeRefusal(body.type)
    if (agentOnly) {
      sendApiError(reply, 400, 'TRIGGER_TYPE_UNAVAILABLE', agentOnly)
      return reply
    }

  // Who set it up, recorded as an agent trigger records it; it grants nothing.
  const trigger = await createWorkflowTrigger(prisma, installationId, body, {
    actorContext,
    ...(actorContext.actor.actorType === 'user' ? { authorUserId: actorContext.actor.actorId } : {}),
  })
  if (!trigger) {
    sendApiError(reply, 400, 'TRIGGER_INVALID', 'Trigger configuration is invalid')
    return reply
  }

  await auditWorkflowMutation(prisma, actorContext, {
    action: 'workflow.trigger.created',
    metadata: { installationId },
    resourceId: trigger.id,
    resourceType: 'workflow_trigger',
    status: trigger.status,
  })

  return reply.code(201).send(createApiResponse(AgentTriggerRecordSchema.parse(trigger)))
  })
}
