import { projectOwningTeamId, publishTaskActivity } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  AddTaskDocumentLinkSchema, AddTaskDocumentLinkResultSchema, DocumentLinkedTicketsParamsSchema,
  DocumentLinkedTicketsQuerySchema, DocumentLinkedTicketsSchema, RemoveTaskDocumentLinkParamsSchema,
  TaskDocumentLinkParamsSchema, TaskLinkedDocumentSchema,
} from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  addTaskDocumentLink, listDocumentLinkedTickets, listTaskDocumentLinks, removeTaskDocumentLink,
  TaskDocumentLinkError, type TaskDocumentLinkContext,
} from '@nessie/team-admin'
import { taskActorFromContext } from '../services/task-labels.js'
import { createTaskActivityGate } from './task-activity-gate.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'

export const registerTaskDocumentLinkRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const gate = createTaskActivityGate(deps)
  const access = createKnowledgeAccess(deps)
  const errorStatus = { NOT_FOUND: 404, DOCUMENT_NOT_FOUND: 404, PROJECT_REQUIRED: 409, READ_ONLY: 403 } as const
  const handle = async <T>(run: () => Promise<T>) => {
    try { return { value: await run() } }
    catch (error) {
      if (error instanceof TaskDocumentLinkError) return { error }
      throw error
    }
  }

  for (const method of ['GET', 'POST', 'DELETE'] as const) {
    app.route({ method, url: `/api/knowledge-base/tasks/:taskId/links${method === 'DELETE' ? '/:pageId' : ''}`,
      handler: async (request, reply) => {
        const params = parseInput(method === 'DELETE' ? RemoveTaskDocumentLinkParamsSchema
          : TaskDocumentLinkParamsSchema, request.params, reply, 'params')
        if (!params) return reply
        const admitted = await gate(request, reply, params.taskId)
        if (!admitted || admitted.actor.userId === null) return reply
        const decision = await requireKnowledgePolicy(deps, admitted.actorContext, reply,
          'knowledge_page', 'view')
        if (!decision) return reply
        const context: TaskDocumentLinkContext = { prisma: deps.prisma, provider: access.provider,
          viewer: await access.buildViewer(admitted.actorContext),
          actor: admitted.actor, actorContext: admitted.actorContext }
        const result = await handle(async () => {
          if (method === 'GET') return z.array(TaskLinkedDocumentSchema).parse(
            await listTaskDocumentLinks(context, params.taskId))
          if (method === 'DELETE') {
            const removal = RemoveTaskDocumentLinkParamsSchema.parse(params)
            await removeTaskDocumentLink(context, params.taskId, removal.pageId)
            return { removed: true }
          }
          const body = parseInput(AddTaskDocumentLinkSchema, request.body, reply)
          if (!body) return null
          return AddTaskDocumentLinkResultSchema.parse(await addTaskDocumentLink(context, params.taskId, body.pageId))
        })
        if (result.error) return sendApiError(reply, errorStatus[result.error.code],
          `TASK_DOCUMENT_${result.error.code}`, 'The document link is unavailable for this ticket')
        if (method !== 'GET' && !reply.sent) {
          const task = await deps.prisma.task.findUnique({ where: { id: params.taskId }, select: { projectId: true } })
          const teamId = task?.projectId ? await projectOwningTeamId(deps.prisma, task.projectId) : null
          if (teamId && task?.projectId) await publishTaskActivity(deps.realtimeHub, {
            organizationId: admitted.actor.organizationId, taskId: params.taskId, projectId: task.projectId, teamId,
            changes: ['documents'],
          })
        }
        return reply.sent ? reply : createApiResponse(result.value)
      },
    })
  }

  // The same link, read from the document: the tickets that link it. Policy is
  // asked before any lookup, and a page the person may not read answers as a
  // missing one.
  app.get('/api/knowledge-base/pages/:pageId/tickets', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    const params = parseInput(DocumentLinkedTicketsParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(DocumentLinkedTicketsQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'view'))) return reply
    const actor = taskActorFromContext(actorContext)
    if (actor.userId === null) return sendApiError(reply, 404, 'TASK_DOCUMENT_DOCUMENT_NOT_FOUND',
      'The document is unavailable')
    const context: TaskDocumentLinkContext = { prisma: deps.prisma, provider: access.provider,
      viewer: await access.buildViewer(actorContext), actor, actorContext }
    const result = await handle(() => listDocumentLinkedTickets(context, params.pageId, query))
    if (result.error) return sendApiError(reply, errorStatus[result.error.code],
      `TASK_DOCUMENT_${result.error.code}`, 'The document is unavailable')
    return createApiResponse(DocumentLinkedTicketsSchema.parse(result.value))
  })
}
