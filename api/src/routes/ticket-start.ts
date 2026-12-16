import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor } from '@nessie/schemas'
import { canActorEditProjectBoards, isUuid, loadTaskTicketWork, lockTaskHomeBoard,
  recordTaskEvent, ticketStartSnapshot } from '@nessie/team-admin'
import { z } from 'zod'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import { emitAuditEvent } from '../services/audit.js'
import { getTask } from '../services/tasks.js'
import { ticketWorkViewerEntitlements } from '../services/ticket-work-viewer.js'
import type { RouteDeps } from './types.js'

const press = z.object({
  nonce: z.string().uuid(), expires: z.number().int(), proof: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()
const path = '/api/v1/tasks/:taskId/work/start/:triggerId'

/** A first-party session asks for the exact preview to display, then returns
 * its signed challenge. Only the hash is retained on the one durable event. */
export const registerTicketStart = (app: FastifyInstance, deps: RouteDeps) => {
  const { prisma } = deps
  const handle = (preview: boolean) => async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    const { taskId, triggerId } = routeParams(request.params, 'taskId', 'triggerId')
    const origin = taskEventOriginFor(request)
    const userId = actor.actor.actorId
    const organizationId = actor.tenant.organizationId
    const teamId = selectedTeamIdOf(actor.tenant)
    const unavailable = () => sendApiError(reply, 404, 'NOT_FOUND', 'Ticket start is unavailable')
    const stale = () => sendApiError(reply, 409, 'TICKET_START_CHANGED', 'Review this ticket again before starting.')
    if (origin.kind !== 'session' || actor.actionContext.agentCredentialId || actor.actionContext.agentId
      || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== userId)
      || !isUuid(taskId) || !isUuid(triggerId)) return unavailable()
    const task = await getTask(prisma, taskId, organizationId, await deps.taskVisibilityFor(actor),
      userId, actor.actionContext.uoaIdentity, deps.personDisplays)
    const projectId = task?.projectId
    if (!projectId || !await canActorEditProjectBoards(prisma, actor, projectId)) return unavailable()
    const agentId = task.assigneeAgentId
    if (!agentId) return preview ? unavailable() : stale()
    const input = press.safeParse(request.body)
    if (!preview && !input.success) return stale()
    const scope = { taskId, triggerId, projectId, organizationId, teamId, userId, agentId }
    const view = await loadTaskTicketWork(prisma, { taskId, organizationId, teamId, viewerUserId: userId,
      liveEntitlements: await ticketWorkViewerEntitlements(prisma, actor), isOrganizationAdmin: isAdminActor(actor) })
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid AND agent_id = ${agentId}::uuid FOR SHARE`
      const { home } = await lockTaskHomeBoard(tx, taskId)
      if (!home || home.projectId !== projectId || home.organizationId !== organizationId
        || !await canActorEditProjectBoards(tx, actor, projectId)) return null
      const challenge = !preview && input.success ? input.data : null
      const confirmationHash = challenge && createHash('sha256').update(JSON.stringify([
        organizationId, teamId, userId, taskId, triggerId, challenge,
      ])).digest('hex')
      if (confirmationHash) {
        const previous = await tx.taskEvent.findFirst({ where: { taskId, eventType: 'work_start_confirmed',
          payload: { path: ['confirmationHash'], equals: confirmationHash } }, select: { id: true } })
        if (previous) return { eventId: previous.id, replay: true }
      }
      if (!view.startableAssignmentTriggers?.some(rule => rule.id === triggerId)) return null
      const snapshot = await ticketStartSnapshot(tx, scope)
      if (!snapshot) return null
      const { digest, launchRevision, assignmentRevision } = snapshot
      const { nonce, expires } = challenge ?? { nonce: randomUUID(), expires: Date.now() + 10 * 60_000 }
      const proof = createHmac('sha256', deps.authSecret)
        .update(JSON.stringify(['ticket-start-v2', nonce, expires, digest, snapshot.startGeneration])).digest('hex')
      if (preview) return { preview: snapshot.preview, confirmation: { nonce, expires, proof } }
      if (!challenge || !confirmationHash || expires <= Date.now()
        || !timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(challenge.proof, 'hex'))) return null
      // Consume every outstanding preview of this generation under the ticket lock.
      const { startGeneration } = await tx.task.update({ where: { id: taskId },
        data: { startGeneration: { increment: 1 } }, select: { startGeneration: true } })
      const event = await recordTaskEvent(tx, { taskId, eventType: 'work_start_confirmed',
        payload: { by: userId, origin, triggerId, assigneeAgentId: agentId, assignmentRevision,
          digest, launchRevision, startGeneration, confirmationHash }, scope: { organizationId, projectId } })
      return { eventId: event.id, replay: false }
    })
    if (!result) return preview ? unavailable() : stale()
    if ('preview' in result) return createApiResponse(result)
    if (!result.replay) await emitAuditEvent(prisma, { actorContext: actor, action: 'ticket.work.start_requested',
      resourceType: 'agent_trigger', resourceId: triggerId, outcome: 'success', metadata: { taskId, eventId: result.eventId } })
    return reply.code(202).send(createApiResponse({ eventId: result.eventId }))
  }
  app.post(`${path}/confirmation`, handle(true))
  app.post(path, handle(false))
}
