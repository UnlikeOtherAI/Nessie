import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { ScheduledTriggerLaunchOriginSchema, workflowSteps, WorkflowGraphV2Schema, type WorkflowCursor } from '@nessie/schemas'
import { refreshWorkflowReceipts, workflowViewer, findAccessibleTask } from '@nessie/team-admin'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { FastifyInstance } from 'fastify'
import { isWorkflowCommand } from '@nessie/schemas'
import { workflowCommand, isWorkflowAdmin, memberWorkflowRead } from '@nessie/team-admin'
import { z } from 'zod'
import { createApiResponse, sendApiError } from '../../lib/api.js'
import { workflowCommands } from '../../contracts/workflows.js'
import type { RouteDeps } from '../types.js'

export function registerWorkflowV2Routes(app: FastifyInstance, deps: RouteDeps) {
  // Only a signed-in person can accept responsibility. The operation has no
  // MCP or agent counterpart and accepts neither a subject nor a grant ID.
  app.post('/api/v1/workflows/v2/grants/decision', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const input = z.object({ installationId: z.string().uuid(), accept: z.boolean() }).strict().safeParse(request.body)
    if (!input.success) return sendApiError(reply, 400, 'WORKFLOW_INVALID', 'Invalid installation')
    if (!isWorkflowAdmin(actor) || actor.actor.actorType !== 'user' || actor.actionContext.agentId || actor.actionContext.agentCredentialId ||
      (await consumeActorHumanAuthority(deps.prisma, actor)).status !== 'allowed')
      return sendApiError(reply, 403, 'FORBIDDEN', 'A live person must authorize this installation.')
    const { userId, organizationId, teamId } = workflowViewer(actor)
    const result = await deps.prisma.workflowInstallationV2.updateMany({
      where: { id: input.data.installationId, revision: { definition: { organizationId, teamId } },
        OR: [{ responsibleActorId: null }, { responsibleActorId: userId }] },
      data: input.data.accept ? {
        responsibleActorId: userId, grantId: randomUUID(), healthIssue: null, revokedAt: null, authorizedAt: new Date(),
        grantOrigin: ScheduledTriggerLaunchOriginSchema.parse({ userId, organizationId, teamId,
          uoaIdentity: actor.actionContext.uoaIdentity }),
      } : { revokedAt: new Date(), grantOrigin: Prisma.DbNull, authorizedAt: null },
    })
    if (!result.count) return sendApiError(reply, 404, 'NOT_FOUND', 'Installation unavailable')
    return createApiResponse({ accepted: input.data.accept })
  })
  app.post('/api/v1/workflows/v2/approvals/decision', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const input = z.object({
      runId: z.string().uuid(), nodeId: z.string().min(1).max(512), expectedVersion: z.number().int().positive(),
      outcome: z.enum(['approved', 'changes']),
    }).strict().safeParse(request.body)
    if (!input.success) return sendApiError(reply, 400, 'WORKFLOW_INVALID', 'Invalid decision')
    if (!isWorkflowAdmin(actor) || actor.actor.actorType !== 'user' || actor.actionContext.agentId || actor.actionContext.agentCredentialId)
      return sendApiError(reply, 403, 'FORBIDDEN', 'A person must review this request.')
    const viewer = workflowViewer(actor)
    const { runId: id, expectedVersion: version, nodeId, outcome } = input.data
    const result = await deps.prisma.$transaction(async tx => {
      const where = { id, version, delegatedActorId: viewer.userId, status: 'waiting' }
      const row = await tx.workflowRunV2.findFirst({
        where: { ...where, revision: { definition: { teamId: viewer.teamId, organizationId: viewer.organizationId } } },
        include: { revision: true, installation: true },
      })
      if (!row || row.installation.revokedAt || row.grantId && row.grantId !== row.installation.grantId ||
        row.taskId && !await findAccessibleTask(tx, viewer, row.taskId)) return null
      const cursor = row.cursor as unknown as WorkflowCursor
      const graph = WorkflowGraphV2Schema.parse(cursor.plan?.graph ?? row.revision.graph)
      if (await refreshWorkflowReceipts(tx, id, graph, cursor)) return null
      const step = workflowSteps(graph, cursor).get(nodeId)
      if (!step || !(step.node.type === 'human_approval' || step.node.type === 'hold' && outcome === 'approved')) return null
      const previous = step.cursor.results[step.node.id]
      const outcomes = step.node.type === 'hold' ? ['hold'] : ['human_approval', 'approval_requested']
      if (previous?.state !== 'waiting' || !outcomes.includes(previous.outcome ?? '')) return null
      if ((await consumeActorHumanAuthority(tx, actor)).status !== 'allowed') return null
      const decision = { nodeId, outcome, actorId: viewer.userId, version, decidedAt: new Date().toISOString() }
      cursor.decisions = [...cursor.decisions ?? [], decision]
      step.cursor.results[step.node.id] = { state: 'completed', outcome, deploymentStamp: previous.deploymentStamp,
        ...(outcome === 'approved' ? { requiredState: 'approved' as const } : {}) }
      const changed = await tx.workflowRunV2.updateMany({ where, data: {
        cursor: cursor as unknown as Prisma.InputJsonValue, status: 'pending', version: { increment: 1 },
      } })
      if (!changed.count) return null
      await enqueueQueueJob(tx, {
        topic: 'workflow.run.execute', idempotencyKey: 'workflow-v2:' + id + ':' + (version + 1),
        payload: { graphVersion: 2, dispatchVersion: version + 1, actorContext: actor, workflowRunId: id },
      })
      return decision
    })
    if (!result) return sendApiError(reply, 409, 'WORKFLOW_CONFLICT', 'Reload the request before deciding.')
    return createApiResponse(result)
  })
  app.route({ method: ['GET', 'POST'], url: '/api/v1/workflows/v2/:command', handler: async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { command } = z.object({ command: z.string() }).parse(request.params)
    if (!isWorkflowCommand(command)) return sendApiError(reply, 404, 'NOT_FOUND', 'Unknown workflow command')
    if (!isWorkflowAdmin(actor) && !memberWorkflowRead(command))
      return sendApiError(reply, 403, 'FORBIDDEN', 'Workflow admin access required')
    if (request.method === 'GET' && !memberWorkflowRead(command)) return sendApiError(reply, 405, 'METHOD', 'Use POST')
    const args = workflowCommands[command].schema.safeParse(request.method === 'GET' ? request.query : request.body)
    if (!args.success) return sendApiError(reply, 400, 'WORKFLOW_INVALID', JSON.stringify(args.error.issues))
    try {
      return createApiResponse(await workflowCommand(deps.prisma, actor, command, args.data, () => {}))
    } catch (e) {
      if (e instanceof Error && /^[A-Z_]+$/.test(e.message)) return sendApiError(reply, 409, e.message, e.message)
      if (e && typeof e === 'object' && 'code' in e && ['P2025', 'P2002'].includes(String(e.code)))
        return sendApiError(reply, 409, 'WORKFLOW_CONFLICT', 'Reload the workflow and try again.')
      throw e
    }
  } })
}
