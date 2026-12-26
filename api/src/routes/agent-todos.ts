import { routeParams } from '../lib/request-input.js'
import { loadAvailableAgent, loadTodoRecordScope, publishTodoUpdate,
  requestedTodoCreationScope, requireInstanceActor, requireTemplateActor } from './agent-todo-access.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { startAgentTodoRun } from '@nessie/team-admin'
import { claimThreadRunOrPend, enqueueRunExecution } from '@nessie/db'
import { z } from 'zod'
import { DEFAULT_PAGE_LIMIT } from '@nessie/schemas'

import {
  AgentTodoListItemSchema,
  AgentTodoListResponseSchema,
  AgentTodoAgentParamsSchema,
  AgentTodoParamsSchema,
  AgentTodoRecordSchema,
  AgentTodoStepParamsSchema,
  AgentTodoTemplateParamsSchema,
  AgentTodoTemplateRecordSchema,
  CreateAgentTodoBodySchema,
  CreateAgentTodoTemplateBodySchema,
  EmptyAgentTodoBodySchema,
  ListAgentTodosQuerySchema,
  ListAgentTodoItemsQuerySchema,
  ListAgentTodoTemplatesQuerySchema,
  RunAgentTodoBodySchema,
  UpdateAgentTodoStepBodySchema,
  UpdateAgentTodoTemplateBodySchema,
} from '../contracts/agent-todos.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { refuseAgentsNotAllowedForMember } from '../lib/member-agent-allowance.js'
import {
  readIfMatchRevision,
  sendMalformedIfMatch,
  sendRevisionConflict,
} from '../lib/if-match.js'
import {
  AGENT_TODO_ERROR_CODES,
  AgentTodoError,
  archiveAgentTodoTemplate,
  cancelAgentTodo,
  createAgentTodoFromTemplate,
  createAgentTodoTemplate,
  createStandaloneAgentTodo,
  getAgentTodo,
  getAgentTodoTemplate,
  listAgentTodoTemplates,
  listAgentTodos,
  listAgentTodoItems,
  updateAgentTodoStep,
  updateAgentTodoTemplate,
} from '../services/agent-todos.js'
import type { RouteDeps } from './types.js'

const sendAgentTodoError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof AgentTodoError)) return false
  const status = error.code === AGENT_TODO_ERROR_CODES.NOT_FOUND
    || error.code === AGENT_TODO_ERROR_CODES.STEP_NOT_FOUND
    || error.code === AGENT_TODO_ERROR_CODES.TEMPLATE_NOT_FOUND
    ? 404
    : 409
  sendApiError(reply, status, error.code, error.message)
  return true
}

export const registerAgentTodoRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  app.get('/api/v1/agents/:agentId/todo-templates', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(
      AgentTodoAgentParamsSchema,
      request.params,
      reply,
      'params',
    )
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const query = parseInput(
      ListAgentTodoTemplatesQuerySchema,
      request.query ?? {},
      reply,
      'query',
    )
    if (!query) return reply

    const templates = await listAgentTodoTemplates(deps.prisma, {
      ...agent,
      includeArchived: query.includeArchived === 'true',
    })
    return createApiResponse(AgentTodoTemplateRecordSchema.array().parse(templates))
  })

  app.get('/api/v1/agents/:agentId/todo-items', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoAgentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const query = parseInput(ListAgentTodoItemsQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply

    const page = await listAgentTodoItems(deps.prisma, {
      ...agent,
      ...query,
      limit: query.limit ?? DEFAULT_PAGE_LIMIT,
      visibility: await deps.createAgentVisibilityScope(actorContext),
    })
    return reply.send(AgentTodoListResponseSchema.parse(
      createApiResponse(AgentTodoListItemSchema.array().parse(page.data), page.meta),
    ))
  })

  app.post('/api/v1/agents/:agentId/todo-templates', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoAgentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const body = parseInput(CreateAgentTodoTemplateBodySchema, request.body, reply)
    if (!body) return reply
    const scope = await requestedTodoCreationScope(deps, actorContext, agent, body.visibility, reply)
    if (!scope || !requireTemplateActor(deps, actorContext, scope, reply)) return reply

    const template = await createAgentTodoTemplate(deps.prisma, {
      ...scope,
      ...body,
      authorType: 'user',
      createdByUserId: actorContext.actor.actorId,
      proposedByRunId: null,
      status: body.status ?? 'draft',
    })
    return reply.code(201).send(
      createApiResponse(AgentTodoTemplateRecordSchema.parse(template)),
    )
  })

  app.get(
    '/api/v1/agents/:agentId/todo-templates/:templateId',
    async (request, reply) => {
      const actorContext = deps.requireActorContext(request, reply)
      if (!actorContext) return reply
      const params = parseInput(
        AgentTodoTemplateParamsSchema,
        request.params,
        reply,
        'params',
      )
      if (!params) return reply
      const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
      if (!agent) return reply
      const scope = await loadTodoRecordScope(deps, agent, 'template', params.templateId, reply)
      if (!scope) return reply
      const template = await getAgentTodoTemplate(deps.prisma, {
        ...scope,
        templateId: params.templateId,
      })
      if (!template) {
        sendApiError(
          reply,
          404,
          AGENT_TODO_ERROR_CODES.TEMPLATE_NOT_FOUND,
          'To-do template not found.',
        )
        return reply
      }
      return createApiResponse(AgentTodoTemplateRecordSchema.parse(template))
    },
  )

  app.put(
    '/api/v1/agents/:agentId/todo-templates/:templateId',
    async (request, reply) => {
      const actorContext = deps.requireActorContext(request, reply)
      if (!actorContext) return reply
      const params = parseInput(
        AgentTodoTemplateParamsSchema,
        request.params,
        reply,
        'params',
      )
      if (!params) return reply
      const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
      if (!agent) return reply
      const scope = await loadTodoRecordScope(deps, agent, 'template', params.templateId, reply)
      if (!scope || !requireTemplateActor(deps, actorContext, scope, reply)) return reply
      const body = parseInput(UpdateAgentTodoTemplateBodySchema, request.body, reply)
      if (!body) return reply

      // Same lost-update protection as dashboards.ts: a caller states the
      // revision it edited via `If-Match` and a stale write is refused rather
      // than silently overwritten. `body.version` remains the fallback for a
      // caller that has not moved to the header yet; the header wins when set.
      const ifMatch = readIfMatchRevision(request)
      if (ifMatch.kind === 'malformed') {
        sendMalformedIfMatch(reply)
        return reply
      }
      const version = ifMatch.kind === 'revision' ? ifMatch.revision : body.version

      let template
      try {
        template = await updateAgentTodoTemplate(deps.prisma, {
          ...scope,
          ...body,
          createdByUserId: actorContext.actor.actorId,
          templateId: params.templateId,
          version,
        })
      } catch (error) {
        if (error instanceof AgentTodoError && error.code === AGENT_TODO_ERROR_CODES.TEMPLATE_CHANGED) {
          const current = await getAgentTodoTemplate(deps.prisma, {
            ...scope,
            templateId: params.templateId,
          })
          sendRevisionConflict(reply, error.code, error.message, current?.version ?? version)
          return reply
        }
        if (sendAgentTodoError(reply, error)) return reply
        throw error
      }
      if (!template) {
        sendApiError(
          reply,
          404,
          AGENT_TODO_ERROR_CODES.TEMPLATE_NOT_FOUND,
          'To-do template not found.',
        )
        return reply
      }
      return createApiResponse(AgentTodoTemplateRecordSchema.parse(template))
    },
  )

  app.post(
    '/api/v1/agents/:agentId/todo-templates/:templateId/archive',
    async (request, reply) => {
      const actorContext = deps.requireActorContext(request, reply)
      if (!actorContext) return reply
      const params = parseInput(
        AgentTodoTemplateParamsSchema,
        request.params,
        reply,
        'params',
      )
      if (!params) return reply
      const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
      if (!agent) return reply
      const scope = await loadTodoRecordScope(deps, agent, 'template', params.templateId, reply)
      if (!scope || !requireTemplateActor(deps, actorContext, scope, reply)) return reply
      if (!parseInput(EmptyAgentTodoBodySchema, request.body ?? {}, reply)) return reply

      const template = await archiveAgentTodoTemplate(deps.prisma, {
        ...scope,
        templateId: params.templateId,
      })
      if (!template) {
        sendApiError(
          reply,
          404,
          AGENT_TODO_ERROR_CODES.TEMPLATE_NOT_FOUND,
          'To-do template not found.',
        )
        return reply
      }
      return createApiResponse(AgentTodoTemplateRecordSchema.parse(template))
    },
  )

  app.get('/api/v1/agents/:agentId/todos', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoAgentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const query = parseInput(
      ListAgentTodosQuerySchema,
      request.query ?? {},
      reply,
      'query',
    )
    if (!query) return reply

    const todos = await listAgentTodos(deps.prisma, {
      ...agent,
      status: query.status,
      visibility: await deps.createAgentVisibilityScope(actorContext),
    })
    return createApiResponse(AgentTodoRecordSchema.array().parse(todos))
  })

  app.post('/api/v1/agents/:agentId/todos', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoAgentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const body = parseInput(CreateAgentTodoBodySchema, request.body, reply)
    if (!body) return reply
    const scope = await requestedTodoCreationScope(deps, actorContext, agent, body.visibility, reply)
    if (!scope) return reply

    try {
      const todo = 'templateId' in body
        ? await createAgentTodoFromTemplate(deps.prisma, {
            ...scope,
            createdByUserId: actorContext.actor.actorId,
            templateId: body.templateId,
            allowSharedTemplate: Boolean(scope.principalUserId && !agent.principalUserId),
          })
        : await createStandaloneAgentTodo(deps.prisma, {
            ...scope,
            createdByUserId: actorContext.actor.actorId,
            steps: body.steps,
            title: body.title,
          })
      await publishTodoUpdate(deps, scope, todo.id)
      return reply.code(201).send(createApiResponse(AgentTodoRecordSchema.parse(todo)))
    } catch (error) {
      if (sendAgentTodoError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/v1/agents/:agentId/todos/:todoId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const scope = await loadTodoRecordScope(deps, agent, 'todo', params.todoId, reply)
    if (!scope) return reply

    const todo = await getAgentTodo(deps.prisma, {
      ...scope,
      todoId: params.todoId,
      visibility: await deps.createAgentVisibilityScope(actorContext),
    })
    if (!todo) {
      sendApiError(reply, 404, AGENT_TODO_ERROR_CODES.NOT_FOUND, 'To-do not found.')
      return reply
    }
    return createApiResponse(AgentTodoRecordSchema.parse(todo))
  })

  // A chat card carries only a to-do id. Resolve its owning agent first, then
  // apply the same agent gate as every nested to-do route so metadata never
  // turns a room message into an ACL bypass.
  app.get('/api/v1/agents/todos/:todoId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const todoId = routeParams(request.params).todoId
    if (!todoId || !z.string().uuid().safeParse(todoId).success) {
      sendApiError(reply, 404, AGENT_TODO_ERROR_CODES.NOT_FOUND, 'To-do not found.')
      return reply
    }
    const todoIdentity = await deps.prisma.agentTodo.findUnique({
      where: { id: todoId }, select: { agentId: true },
    })
    if (!todoIdentity) {
      sendApiError(reply, 404, AGENT_TODO_ERROR_CODES.NOT_FOUND, 'To-do not found.')
      return reply
    }
    const agent = await loadAvailableAgent(deps, actorContext, todoIdentity.agentId, reply)
    if (!agent) return reply
    const scope = await loadTodoRecordScope(deps, agent, 'todo', todoId, reply)
    if (!scope) return reply
    const todo = await getAgentTodo(deps.prisma, {
      ...scope,
      todoId,
      visibility: await deps.createAgentVisibilityScope(actorContext),
    })
    if (!todo) {
      sendApiError(reply, 404, AGENT_TODO_ERROR_CODES.NOT_FOUND, 'To-do not found.')
      return reply
    }
    return createApiResponse(AgentTodoRecordSchema.parse(todo))
  })

  app.post('/api/v1/agents/:agentId/todos/:todoId/run', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    const params = parseInput(AgentTodoParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    if (await refuseAgentsNotAllowedForMember(deps.prisma, reply, actorContext, [params.agentId])) {
      return reply
    }
    const scope = await loadTodoRecordScope(deps, agent, 'todo', params.todoId, reply)
    if (!scope) return reply
    const body = parseInput(RunAgentTodoBodySchema, request.body, reply)
    if (!body) return reply
    // Deliberately stricter than schedule_task: clicking Run now posts into
    // this room immediately, so a public channel's visibility never suffices.
    const result = await startAgentTodoRun(
      deps.prisma,
      { claimThreadRunOrPend, enqueueRunExecution },
      {
        actorContext,
        ...scope,
        channelId: body.channelId,
        todoId: params.todoId,
      },
    )
    if (result.kind === 'channel_not_found' || result.kind === 'todo_not_found') {
      sendApiError(reply, 404, result.kind === 'todo_not_found' ? AGENT_TODO_ERROR_CODES.NOT_FOUND : 'CHANNEL_NOT_FOUND', 'Resource not found.')
      return reply
    }
    if (result.kind === 'agent_not_bound' || result.kind === 'todo_unavailable') {
      sendApiError(reply, 409, result.kind === 'agent_not_bound' ? 'AGENT_NOT_BOUND' : AGENT_TODO_ERROR_CODES.TODO_UNAVAILABLE, result.kind === 'agent_not_bound' ? 'This agent is not bound to that channel.' : 'Only an unclaimed open to-do can run now.')
      return reply
    }
    return reply.code(202).send(createApiResponse(result.result))
  })

  app.post(
    '/api/v1/agents/:agentId/todos/:todoId/steps/:stepKey',
    async (request, reply) => {
      const actorContext = deps.requireActorContext(request, reply)
      if (!actorContext) return reply
      const params = parseInput(AgentTodoStepParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
      if (!agent) return reply
      const scope = await loadTodoRecordScope(deps, agent, 'todo', params.todoId, reply)
      if (!scope) return reply
      if (!(await requireInstanceActor(
        deps,
        actorContext,
        scope,
        params.todoId,
        reply,
      ))) return reply
      const body = parseInput(UpdateAgentTodoStepBodySchema, request.body, reply)
      if (!body) return reply

      try {
        const todo = await updateAgentTodoStep(deps.prisma, {
          ...scope,
          ...body,
          actor: { id: actorContext.actor.actorId, type: 'user' },
          key: params.stepKey,
          todoId: params.todoId,
          visibility: await deps.createAgentVisibilityScope(actorContext),
        })
        await publishTodoUpdate(deps, scope, todo.id)
        return createApiResponse(AgentTodoRecordSchema.parse(todo))
      } catch (error) {
        if (sendAgentTodoError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post('/api/v1/agents/:agentId/todos/:todoId/cancel', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const scope = await loadTodoRecordScope(deps, agent, 'todo', params.todoId, reply)
    if (!scope) return reply
    if (!(await requireInstanceActor(
      deps,
      actorContext,
      scope,
      params.todoId,
      reply,
    ))) return reply
    if (!parseInput(EmptyAgentTodoBodySchema, request.body ?? {}, reply)) return reply

    try {
      const todo = await cancelAgentTodo(deps.prisma, {
        ...scope,
        todoId: params.todoId,
        visibility: await deps.createAgentVisibilityScope(actorContext),
      })
      await publishTodoUpdate(deps, scope, todo.id)
      return createApiResponse(AgentTodoRecordSchema.parse(todo))
    } catch (error) {
      if (sendAgentTodoError(reply, error)) return reply
      throw error
    }
  })
}
