import { randomUUID } from 'node:crypto'
import { workflowViewer } from '@nessie/team-admin'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { FastifyInstance } from 'fastify'
import { isWorkflowCommand } from '@nessie/schemas'
import { workflowCommand, isWorkflowAdmin } from '@nessie/team-admin'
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
    if (!isWorkflowAdmin(actor) || actor.actor.actorType !== 'user' || actor.actionContext.agentId ||
      (await consumeActorHumanAuthority(deps.prisma, actor)).status !== 'allowed')
      return sendApiError(reply, 403, 'FORBIDDEN', 'A live person must authorize this installation.')
    const { userId, organizationId, teamId } = workflowViewer(actor)
    const result = await deps.prisma.workflowInstallationV2.updateMany({
      where: { id: input.data.installationId, revision: { definition: { organizationId, teamId } },
        OR: [{ responsibleActorId: null }, { responsibleActorId: userId }] },
      data: input.data.accept ? { responsibleActorId: userId, grantId: randomUUID(), revokedAt: null }
        : { revokedAt: new Date() },
    })
    if (!result.count) return sendApiError(reply, 404, 'NOT_FOUND', 'Installation unavailable')
    return createApiResponse({ accepted: input.data.accept })
  })
  app.post('/api/v1/workflows/v2/:command', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!isWorkflowAdmin(actor)) return sendApiError(reply, 403, 'FORBIDDEN', 'Workflow admin access required')
    const { command } = z.object({ command: z.string() }).parse(request.params)
    if (!isWorkflowCommand(command)) return sendApiError(reply, 404, 'NOT_FOUND', 'Unknown workflow command')
    const args = workflowCommands[command].schema.safeParse(request.body)
    if (!args.success) return sendApiError(reply, 400, 'WORKFLOW_INVALID', JSON.stringify(args.error.issues))
    try {
      return createApiResponse(await workflowCommand(deps.prisma, actor, command, args.data, () => {}))
    } catch (e) {
      if (e instanceof Error && /^[A-Z_]+$/.test(e.message)) return sendApiError(reply, 409, e.message, e.message)
      if (e && typeof e === 'object' && 'code' in e && ['P2025', 'P2002'].includes(String(e.code)))
        return sendApiError(reply, 409, 'WORKFLOW_CONFLICT', 'Reload the workflow and try again.')
      throw e
    }
  })
}
