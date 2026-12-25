import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'

import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  CreateIterationBodySchema,
  IterationRecordSchema,
  ProjectInsightsRecordSchema,
  UpdateIterationBodySchema,
} from '../contracts/tasks-board.js'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  createIteration,
  deleteIteration,
  getProjectInsights,
  listIterations,
  updateIteration,
} from '../services/iterations.js'
import { publishBoardChange } from '../realtime/publish-invalidation.js'
import type { RouteDeps } from './types.js'

export const registerIterationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireProjectModifier, isProjectAccessibleToActor } = deps

  // Single seam for every iteration route: a project is only loadable by an
  // org owner or a member of that project, so another team's iterations and
  // delivery insights are not readable org-wide.
  const loadProject = async (actorContext: AuthorizedActionContext, projectId: string) => {
    if (!(await isProjectAccessibleToActor(actorContext, projectId))) return null
    return prisma.project.findFirst({
      where: { id: projectId, organizationId: actorContext.tenant.organizationId },
      select: { id: true, organizationId: true },
    })
  }

  // Resolve an iteration to the project it belongs to, scoped to the org.
  const loadIterationProject = async (iterationId: string, organizationId: string) =>
    prisma.iteration.findFirst({
      where: { id: iterationId, organizationId },
      select: { id: true, projectId: true },
    })

  app.get('/api/v1/tasks/projects/:projectId/iterations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const iterations = await listIterations(prisma, project.id)
    return createApiResponse(IterationRecordSchema.array().parse(iterations))
  })

  app.get('/api/v1/tasks/projects/:projectId/insights', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const insights = await getProjectInsights(prisma, project.id)
    return createApiResponse(ProjectInsightsRecordSchema.parse(insights))
  })

  // An iteration is project shape, exactly as a board or a column is, so it
  // takes the same gate: `requireProjectModifier` (any member of the project, or
  // an organisation owner or admin), not organisation ownership — otherwise a
  // member who can create the board an iteration filters could not create the
  // iteration itself.
  app.post('/api/v1/tasks/projects/:projectId/iterations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, project.id, reply))) return reply
    const body = parseInput(CreateIterationBodySchema, request.body, reply)
    if (!body) return reply

    const iteration = await createIteration(prisma, project, body)
    publishBoardChange(deps.realtimeHub, actorContext, project.id)
    return reply.code(201).send(createApiResponse(IterationRecordSchema.parse(iteration)))
  })

  app.patch('/api/v1/tasks/iterations/:iterationId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { iterationId } = routeParams(request.params, 'iterationId')
    const iteration = await loadIterationProject(iterationId, actorContext.tenant.organizationId)
    if (!iteration) {
      sendApiError(reply, 404, 'ITERATION_NOT_FOUND', 'Iteration not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, iteration.projectId, reply))) return reply
    const body = parseInput(UpdateIterationBodySchema, request.body, reply)
    if (!body) return reply

    const result = await updateIteration(prisma, iteration.projectId, iterationId, body)
    if ('error' in result) {
      if (result.error === 'ALREADY_ACTIVE') {
        sendApiError(reply, 409, result.error, 'Another iteration is already active')
        return reply
      }
      sendApiError(reply, 404, 'ITERATION_NOT_FOUND', 'Iteration not found')
      return reply
    }
    publishBoardChange(deps.realtimeHub, actorContext, iteration.projectId)
    return createApiResponse(IterationRecordSchema.parse(result))
  })

  app.delete('/api/v1/tasks/iterations/:iterationId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { iterationId } = routeParams(request.params, 'iterationId')
    const iteration = await loadIterationProject(iterationId, actorContext.tenant.organizationId)
    if (!iteration) {
      sendApiError(reply, 404, 'ITERATION_NOT_FOUND', 'Iteration not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, iteration.projectId, reply))) return reply

    await deleteIteration(prisma, iteration.projectId, iterationId)
    publishBoardChange(deps.realtimeHub, actorContext, iteration.projectId)
    return acknowledge()
  })
}
