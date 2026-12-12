import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { publishAgentTodoUpdated, startAgentTodoRun } from '@nessie/team-admin'
import { claimThreadRunOrPend, enqueueRunExecution } from '@nessie/db'
import { z } from 'zod'

import {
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
  ListAgentTodoTemplatesQuerySchema,
  RunAgentTodoBodySchema,
  UpdateAgentTodoStepBodySchema,
  UpdateAgentTodoTemplateBodySchema,
} from '../contracts/agent-todos.js'
import { createApiResponse, parseInput, sendApiError, sendCreated } from '../../../platform/http.js'
import {
  readIfMatchRevision,
  sendMalformedIfMatch,
  sendRevisionConflict,
} from '../../../platform/if-match.js'
import type { AgentsSectionDeps } from '../deps.js'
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
  updateAgentTodoStep,
  updateAgentTodoTemplate,
} from '../services/agent-todos.js'

const StandaloneTodoParamsSchema = z.object({ todoId: z.string().optional() })

type AgentTodoRouteDeps = Pick<
  AgentsSectionDeps,
  | 'createAgentVisibilityScope'
  | 'isAgentAccessibleToActor'
  | 'prisma'
  | 'realtimeHub'
  | 'requireActorContext'
  | 'requireOwner'
>

type AvailableAgent = {
  agentId: string
  organizationId: string
  ownerUserId: string | null
}

const publishTodoUpdate = async (
  deps: AgentTodoRouteDeps,
  agent: AvailableAgent,
  todoId: string,
): Promise<void> => {
  await publishAgentTodoUpdated(deps.realtimeHub, {
    agentId: agent.agentId,
    organizationId: agent.organizationId,
    todoId,
  })
}

const loadAvailableAgent = async (
  deps: AgentTodoRouteDeps,
  actorContext: AuthorizedActionContext,
  agentId: string,
  reply: FastifyReply,
): Promise<AvailableAgent | null> => {
  // To-dos deliberately inherit the one agent entitlement predicate. When the
  // visibility proposal changes that predicate, every route here changes with
  // it and no parallel to-do visibility rule can drift (plan §4).
  if (!(await deps.isAgentAccessibleToActor(actorContext, agentId))) {
    sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return null
  }

  const agent = await deps.prisma.agent.findFirst({
    select: { id: true, organizationId: true, ownerUserId: true, todosEnabled: true },
    where: {
      id: agentId,
      organizationId: actorContext.tenant.organizationId,
    },
  })
  if (!agent) {
    sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return null
  }
  if (!agent.todosEnabled) {
    sendApiError(
      reply,
      409,
      'AGENT_TODOS_DISABLED',
      'To-dos are disabled for this agent.',
    )
    return null
  }
  return {
    agentId: agent.id,
    organizationId: actorContext.tenant.organizationId,
    ownerUserId: agent.ownerUserId,
  }
}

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

const requireInstanceActor = async (
  deps: AgentTodoRouteDeps,
  actorContext: AuthorizedActionContext,
  agent: AvailableAgent,
  todoId: string,
  reply: FastifyReply,
): Promise<boolean> => {
  const todo = await deps.prisma.agentTodo.findFirst({
    select: { createdByUserId: true },
    where: {
      agentId: agent.agentId,
      id: todoId,
      organizationId: agent.organizationId,
    },
  })
  if (!todo) {
    sendApiError(reply, 404, AGENT_TODO_ERROR_CODES.NOT_FOUND, 'To-do not found.')
    return false
  }

  const actorId = actorContext.actor.actorId
  const allowed = actorContext.actor.roles?.includes('owner') === true
    || todo.createdByUserId === actorId
    || agent.ownerUserId === actorId
  if (!allowed) {
    sendApiError(
      reply,
      403,
      'AGENT_TODO_ACTION_FORBIDDEN',
      'Only the to-do creator, an organization owner, or the agent steward can change it.',
    )
    return false
  }
  return true
}

export const registerAgentTodoRoutes = (
  app: FastifyInstance,
  deps: AgentTodoRouteDeps,
): void => {
  app.get('/:agentId/todo-templates', async (request, reply) => {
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

  app.post(
    '/:agentId/todo-templates',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoAgentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent || !deps.requireOwner(actorContext, reply)) return reply
    const body = parseInput(CreateAgentTodoTemplateBodySchema, request.body, reply)
    if (!body) return reply

    const template = await createAgentTodoTemplate(deps.prisma, {
      ...agent,
      ...body,
      authorType: 'user',
      createdByUserId: actorContext.actor.actorId,
      proposedByRunId: null,
      status: body.status ?? 'draft',
    })
    return sendCreated(reply, AgentTodoTemplateRecordSchema.parse(template))
  })

  app.put(
    '/:agentId/todo-templates/:templateId',
    { config: { rateLimitBucket: 'agentWriteIp' } },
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
      if (!agent || !deps.requireOwner(actorContext, reply)) return reply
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
          ...agent,
          ...body,
          createdByUserId: actorContext.actor.actorId,
          templateId: params.templateId,
          version,
        })
      } catch (error) {
        if (error instanceof AgentTodoError && error.code === AGENT_TODO_ERROR_CODES.TEMPLATE_CHANGED) {
          const current = await getAgentTodoTemplate(deps.prisma, {
            agentId: agent.agentId,
            organizationId: agent.organizationId,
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
    '/:agentId/todo-templates/:templateId/archive',
    { config: { rateLimitBucket: 'agentWriteIp' } },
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
      if (!agent || !deps.requireOwner(actorContext, reply)) return reply
      if (!parseInput(EmptyAgentTodoBodySchema, request.body ?? {}, reply)) return reply

      const template = await archiveAgentTodoTemplate(deps.prisma, {
        ...agent,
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

  app.get('/:agentId/todos', async (request, reply) => {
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
      visibility: deps.createAgentVisibilityScope(actorContext),
    })
    return createApiResponse(AgentTodoRecordSchema.array().parse(todos))
  })

  app.post(
    '/:agentId/todos',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoAgentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const body = parseInput(CreateAgentTodoBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const todo = 'templateId' in body
        ? await createAgentTodoFromTemplate(deps.prisma, {
            ...agent,
            createdByUserId: actorContext.actor.actorId,
            templateId: body.templateId,
          })
        : await createStandaloneAgentTodo(deps.prisma, {
            ...agent,
            createdByUserId: actorContext.actor.actorId,
            steps: body.steps,
            title: body.title,
          })
      await publishTodoUpdate(deps, agent, todo.id)
      return reply.code(201).send(createApiResponse(AgentTodoRecordSchema.parse(todo)))
    } catch (error) {
      if (sendAgentTodoError(reply, error)) return reply
      throw error
    }
  })

  app.get('/:agentId/todos/:todoId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply

    const todo = await getAgentTodo(deps.prisma, {
      ...agent,
      todoId: params.todoId,
      visibility: deps.createAgentVisibilityScope(actorContext),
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
  app.get('/todos/:todoId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsedParams = StandaloneTodoParamsSchema.safeParse(request.params)
    const todoId = parsedParams.success ? parsedParams.data.todoId : undefined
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
    const todo = await getAgentTodo(deps.prisma, {
      ...agent,
      todoId,
      visibility: deps.createAgentVisibilityScope(actorContext),
    })
    if (!todo) {
      sendApiError(reply, 404, AGENT_TODO_ERROR_CODES.NOT_FOUND, 'To-do not found.')
      return reply
    }
    return createApiResponse(AgentTodoRecordSchema.parse(todo))
  })

  app.post(
    '/:agentId/todos/:todoId/run',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    const body = parseInput(RunAgentTodoBodySchema, request.body, reply)
    if (!body) return reply
    // Deliberately stricter than schedule_task: clicking Run now posts into
    // this room immediately, so a public channel's visibility never suffices.
    const result = await startAgentTodoRun(
      deps.prisma,
      { claimThreadRunOrPend, enqueueRunExecution },
      {
        actorContext,
        agentId: agent.agentId,
        channelId: body.channelId,
        organizationId: agent.organizationId,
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
    '/:agentId/todos/:todoId/steps/:stepKey',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
      const actorContext = deps.requireActorContext(request, reply)
      if (!actorContext) return reply
      const params = parseInput(AgentTodoStepParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
      if (!agent) return reply
      if (!(await requireInstanceActor(
        deps,
        actorContext,
        agent,
        params.todoId,
        reply,
      ))) return reply
      const body = parseInput(UpdateAgentTodoStepBodySchema, request.body, reply)
      if (!body) return reply

      try {
        const todo = await updateAgentTodoStep(deps.prisma, {
          ...agent,
          ...body,
          actor: { id: actorContext.actor.actorId, type: 'user' },
          key: params.stepKey,
          todoId: params.todoId,
          visibility: deps.createAgentVisibilityScope(actorContext),
        })
        await publishTodoUpdate(deps, agent, todo.id)
        return createApiResponse(AgentTodoRecordSchema.parse(todo))
      } catch (error) {
        if (sendAgentTodoError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post(
    '/:agentId/todos/:todoId/cancel',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentTodoParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAvailableAgent(deps, actorContext, params.agentId, reply)
    if (!agent) return reply
    if (!(await requireInstanceActor(
      deps,
      actorContext,
      agent,
      params.todoId,
      reply,
    ))) return reply
    if (!parseInput(EmptyAgentTodoBodySchema, request.body ?? {}, reply)) return reply

    try {
      const todo = await cancelAgentTodo(deps.prisma, {
        ...agent,
        todoId: params.todoId,
        visibility: deps.createAgentVisibilityScope(actorContext),
      })
      await publishTodoUpdate(deps, agent, todo.id)
      return createApiResponse(AgentTodoRecordSchema.parse(todo))
    } catch (error) {
      if (sendAgentTodoError(reply, error)) return reply
      throw error
    }
  })
}
